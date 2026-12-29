// A simulated device for the end-to-end tests. It speaks the protocol of
// iot-firmware, by UDP as the firmware does. There is no firmware for TCP, so
// the messages are the same with their length in front, as TCPTransport expects.
//
// Usage: device <udp|tcp> <port, 0 for a free one>
//
// Commands are read from stdin, one per line. All numbers are decimal, except
// for the MAC address. Those down to "vcc" send an event:
//
//   button <index> <down> <down changed> <repeat> <longpress> <previous duration> <pressed>...
//   input <index> <down>
//   rf433 <protocol> <value>
//   vcc <millivolts>
//   esp-now <MAC address, e.g. 70:03:9f:07:83:df> <button|input|vcc> ...
//
//   silent <0|1>    stops answering, as a device which hangs
//
// Everything that happens is written to stdout, one line each:
//
//   listening <port>
//   output <index> <on>
//   led <index> <duty>
//   indicator <index> <mode> <blink count>
//   output-ng-binary <index> <value>
//   output-ng-dimmable <index> <ramp time> <value>
//   restart
//
// Ends when stdin is closed, so it cannot outlive the test which started it.

#include <arpa/inet.h>
#include <netinet/in.h>
#include <poll.h>
#include <sys/socket.h>
#include <unistd.h>

#include <chrono>
#include <csignal>
#include <cstdint>
#include <cstdio>
#include <cstdlib>
#include <cstring>
#include <iostream>
#include <map>
#include <sstream>
#include <string>
#include <vector>

using Payload = std::vector<unsigned char>;

// "unsigned long" has 4 bytes on an ESP, but 8 bytes here
using UnsignedLong = uint32_t;

// firmware: src/services/service-ids.h
enum ServiceId
{
  HELLO = 1,
  ASYNC = 3,
  BME280 = 5,
  OUTPUT_NG_BINARY = 0x0c,
  OUTPUT_NG_DIMMABLE = 0x0e,
  OUTPUT = 0xa0,
  LED = 0xb0,
  INDICATOR = 0xc0,
  KEEPALIVE = 0xff,
};

// firmware: src/events/event-ids.h, "output-ng" uses the id of its service
enum EventId
{
  BUTTON = 0,
  INPUT = 0xa0,
  RF433 = 0xfc,
  VCC = 0xfd,
  ESP_NOW = 0xfe,
};

// firmware: src/utils/udp/main.h
const size_t REQUEST_HEADER_LENGTH = 4;
const unsigned char VERSION = 2;
const int REPEAT_COUNT = 3;
const int64_t REPEAT_WINDOW = 200;

// firmware: src/utils/keepalive/setup.cpp
const int64_t EVENT_PEER_TIMEOUT = 10000;

const int64_t ASYNC_DELAY = 100;
const UnsignedLong ITERATE_INFINITE = 0xffffffff;
const int UPDATE_INTERVAL = 5;

[[noreturn]] void fail(const std::string &reason)
{
  std::cerr << "device: " << reason << std::endl;
  exit(1);
}

// milliseconds, as "millis()" of the firmware
int64_t now()
{
  using namespace std::chrono;
  return duration_cast<milliseconds>(steady_clock::now().time_since_epoch()).count();
}

// adds the bytes of a number as they are in memory, just as the firmware does
template <typename T>
void append(Payload &payload, T value)
{
  auto bytes = reinterpret_cast<unsigned char *>(&value);
  payload.insert(payload.end(), bytes, bytes + sizeof(value));
}

// reads a number from the given position on; the caller checks the length
template <typename T>
T read(const Payload &payload, size_t position)
{
  T value;
  memcpy(&value, payload.data() + position, sizeof(value));
  return value;
}

// ---------------------------------------------------------------- network

bool isTcp = false;
bool isSilent = false;

int udpSocket = -1;
int tcpServer = -1;
int tcpClient = -1;
Payload tcpReceived;

// where events go to: whoever sent the last keepalive
sockaddr_in eventPeer = {};
int64_t eventPeerTime = 0;
bool hasEventPeer = false;

int listenOn(int port)
{
  int result = socket(AF_INET, isTcp ? SOCK_STREAM : SOCK_DGRAM, 0);
  if (result < 0)
    fail("cannot create socket");

  int yes = 1;
  setsockopt(result, SOL_SOCKET, SO_REUSEADDR, &yes, sizeof(yes));

  sockaddr_in address = {};
  address.sin_family = AF_INET;
  address.sin_addr.s_addr = htonl(INADDR_LOOPBACK);
  address.sin_port = htons(port);
  if (bind(result, (sockaddr *)&address, sizeof(address)) != 0)
    fail("cannot use port " + std::to_string(port));

  if (isTcp && listen(result, 1) != 0)
    fail("cannot listen");

  socklen_t length = sizeof(address);
  getsockname(result, (sockaddr *)&address, &length);
  std::cout << "listening " << ntohs(address.sin_port) << std::endl;

  return result;
}

// UDP may lose messages, so the firmware repeats those that matter
void sendMessage(const Payload &message, const sockaddr_in &peer, int repeat)
{
  if (isTcp)
  {
    Payload framed = {(unsigned char)message.size()};
    framed.insert(framed.end(), message.begin(), message.end());

    if (tcpClient >= 0)
      send(tcpClient, framed.data(), framed.size(), 0);

    return;
  }

  for (int i = 0; i < repeat; i++)
    sendto(udpSocket, message.data(), message.size(), 0, (const sockaddr *)&peer, sizeof(peer));
}

void sendResponse(unsigned char messageId, const Payload &response, const sockaddr_in &peer)
{
  Payload message = {messageId};
  message.insert(message.end(), response.begin(), response.end());

  sendMessage(message, peer, REPEAT_COUNT);
}

// "event" begins with id and index
void sendEvent(const Payload &event, int repeat = 1)
{
  if (!hasEventPeer || isSilent)
    return;

  Payload message = {0}; // no answer to a request
  message.insert(message.end(), event.begin(), event.end());

  sendMessage(message, eventPeer, repeat);
}

// ---------------------------------------------------------------- output-ng

// firmware: src/utils/output-ng/main.cpp, without ramps
struct OutputNg
{
  unsigned char serviceId;
  unsigned char index;
  UnsignedLong iterations = 0;
  std::vector<Payload> sequence; // items as received, all begin with "holdTime"
  size_t position = 0;
  int64_t nextStep = 0;
  bool isActive = false;

  void end()
  {
    if (isActive)
      sendEvent({serviceId, index, false}, REPEAT_COUNT);

    isActive = false;
  }

  void start(const Payload &request)
  {
    end();

    const size_t itemSize = serviceId == OUTPUT_NG_BINARY ? 5 : 16;

    iterations = read<UnsignedLong>(request, 0);
    sequence.clear();
    for (size_t i = sizeof(iterations); i + itemSize <= request.size(); i += itemSize)
      sequence.push_back(Payload(request.begin() + i, request.begin() + i + itemSize));

    position = 0;
    nextStep = 0;
    isActive = true;
  }

  void update()
  {
    if (!isActive || now() < nextStep)
      return;

    if (!iterations || sequence.empty())
    {
      end();
      return;
    }

    const Payload &item = sequence.at(position);

    if (serviceId == OUTPUT_NG_BINARY)
      std::cout << "output-ng-binary " << (int)index << " " << (int)item.at(4) << std::endl;
    else
      std::cout << "output-ng-dimmable " << (int)index << " " << read<UnsignedLong>(item, 4) << " " << read<double>(item, 8) << std::endl;

    nextStep = now() + read<UnsignedLong>(item, 0);
    position += 1;

    if (position < sequence.size())
      return;

    position = 0;
    if (iterations != ITERATE_INFINITE)
      iterations -= 1;

    Payload event = {serviceId, index, true};
    append<UnsignedLong>(event, iterations);
    sendEvent(event, REPEAT_COUNT);
  }
};

std::map<std::pair<unsigned char, unsigned char>, OutputNg> outputsNg;

// ---------------------------------------------------------------- services

// the answer of the "async" service is sent later
bool isAsyncPending = false;
int64_t asyncTime = 0;
unsigned char asyncMessageId = 0;
sockaddr_in asyncPeer = {};

int64_t requestTimes[256];

void handleRequest(const Payload &message, const sockaddr_in &peer)
{
  if (isSilent || message.size() < REQUEST_HEADER_LENGTH || message[1] != VERSION)
    return;

  unsigned char messageId = message[0];
  unsigned char serviceId = message[2];
  unsigned char index = message[3];
  Payload request(message.begin() + REQUEST_HEADER_LENGTH, message.end());

  // iot-monolith sends every request twice
  if (now() - requestTimes[messageId] < REPEAT_WINDOW)
    return;
  requestTimes[messageId] = now();

  Payload response;

  switch (serviceId)
  {
  case KEEPALIVE:
    if (!request.empty() && request[0] != 0)
    {
      std::cout << "restart" << std::endl;
      return;
    }

    eventPeer = peer;
    eventPeerTime = now();
    hasEventPeer = true;
    break;

  case HELLO:
    for (char character : std::string("HELLO,simulated,BYE"))
      response.push_back(character);
    break;

  case ASYNC:
    isAsyncPending = true;
    asyncTime = now() + ASYNC_DELAY;
    asyncMessageId = messageId;
    asyncPeer = peer;
    return;

  case BME280:
    append<float>(response, 21.5);     // temperature
    append<float>(response, 40.25);    // humidity
    append<float>(response, 101325.0); // pressure
    break;

  case OUTPUT:
    std::cout << "output " << (int)index << " " << (!request.empty() && request[0] != 0) << std::endl;
    break;

  case LED:
    std::cout << "led " << (int)index << " " << (request.empty() ? 0 : (int)request[0]) << std::endl;
    break;

  case INDICATOR:
    if (request.size() < 2)
      return;

    std::cout << "indicator " << (int)index << " " << (int)request[0] << " " << (int)request[1] << std::endl;
    break;

  case OUTPUT_NG_BINARY:
  case OUTPUT_NG_DIMMABLE:
  {
    if (request.size() < sizeof(UnsignedLong))
      return;

    OutputNg &output = outputsNg[{serviceId, index}];
    output.serviceId = serviceId;
    output.index = index;
    output.start(request);
    break;
  }

  default:
    return;
  }

  sendResponse(messageId, response, peer);
}

// ---------------------------------------------------------------- commands

unsigned long readNumber(std::istream &words)
{
  unsigned long result;
  if (!(words >> result))
    fail("command lacks a number");

  return result;
}

// id, index and payload of an event which a node sends itself or by ESP-NOW
Payload makeEvent(const std::string &name, std::istream &words)
{
  Payload event;

  if (name == "button")
  {
    event = {BUTTON};
    for (int i = 0; i < 5; i++) // index, down, down changed, repeat, longpress
      event.push_back(readNumber(words));
    append<UnsignedLong>(event, readNumber(words)); // previous duration

    unsigned long pressed;
    while (words >> pressed)
      event.push_back(pressed);
  }
  else if (name == "input")
  {
    event = {INPUT};
    event.push_back(readNumber(words)); // index
    event.push_back(readNumber(words)); // down
  }
  else if (name == "vcc")
  {
    event = {VCC, 0};
    append<uint16_t>(event, readNumber(words));
  }
  else
    fail("unknown event: " + name);

  return event;
}

void handleCommand(const std::string &line)
{
  std::istringstream words(line);
  std::string name;
  words >> name;

  if (name == "silent")
  {
    isSilent = readNumber(words);
  }
  else if (name == "rf433")
  {
    Payload event = {RF433, 0};
    event.push_back(readNumber(words));             // protocol
    append<UnsignedLong>(event, readNumber(words)); // value

    sendEvent(event);
  }
  else if (name == "esp-now")
  {
    std::string address, inner;
    words >> address >> inner;

    unsigned int mac[6];
    if (sscanf(address.c_str(), "%x:%x:%x:%x:%x:%x", &mac[0], &mac[1], &mac[2], &mac[3], &mac[4], &mac[5]) != 6)
      fail("not a MAC address: " + address);

    Payload event = {ESP_NOW, 0};
    event.insert(event.end(), mac, mac + 6);

    Payload innerEvent = makeEvent(inner, words);
    event.insert(event.end(), innerEvent.begin(), innerEvent.end());

    sendEvent(event);
  }
  else
    sendEvent(makeEvent(name, words));
}

// ---------------------------------------------------------------- main loop

void readUdp()
{
  Payload message(512);
  sockaddr_in peer = {};
  socklen_t peerLength = sizeof(peer);

  auto length = recvfrom(udpSocket, message.data(), message.size(), 0, (sockaddr *)&peer, &peerLength);
  if (length <= 0)
    return;

  message.resize(length);
  handleRequest(message, peer);
}

// a new connection replaces the previous one
void acceptTcp()
{
  if (tcpClient >= 0)
    close(tcpClient);

  tcpClient = accept(tcpServer, nullptr, nullptr);
  tcpReceived.clear();
  hasEventPeer = false;
}

void readTcp()
{
  Payload received(512);

  auto length = recv(tcpClient, received.data(), received.size(), 0);
  if (length <= 0)
  {
    close(tcpClient);
    tcpClient = -1;
    hasEventPeer = false;
    return;
  }

  tcpReceived.insert(tcpReceived.end(), received.begin(), received.begin() + length);

  // the first byte is the length of the message after it
  while (!tcpReceived.empty() && tcpReceived.size() > tcpReceived[0])
  {
    auto begin = tcpReceived.begin() + 1;
    auto end = begin + tcpReceived[0];

    Payload message(begin, end);
    tcpReceived.erase(tcpReceived.begin(), end);

    handleRequest(message, {});
  }
}

void readCommands()
{
  static std::string received;

  char buffer[512];
  auto length = ::read(STDIN_FILENO, buffer, sizeof(buffer));
  if (length <= 0)
    exit(0);

  received.append(buffer, length);

  size_t end;
  while ((end = received.find('\n')) != std::string::npos)
  {
    handleCommand(received.substr(0, end));
    received.erase(0, end + 1);
  }
}

void update()
{
  if (hasEventPeer && now() - eventPeerTime > EVENT_PEER_TIMEOUT)
    hasEventPeer = false;

  if (isAsyncPending && now() >= asyncTime)
  {
    isAsyncPending = false;
    sendResponse(asyncMessageId, {0x0a, 0x0b, 0x0c}, asyncPeer);
  }

  for (auto &[key, output] : outputsNg)
    output.update();
}

int main(int argc, char **argv)
{
  if (argc != 3)
    fail("usage: device <udp|tcp> <port>");

  // writing to a closed connection must not end this process
  signal(SIGPIPE, SIG_IGN);

  for (auto &time : requestTimes)
    time = now() - REPEAT_WINDOW;

  isTcp = std::string(argv[1]) == "tcp";
  (isTcp ? tcpServer : udpSocket) = listenOn(atoi(argv[2]));

  while (true)
  {
    // poll ignores those which are -1
    pollfd sources[] = {
        {STDIN_FILENO, POLLIN, 0},
        {udpSocket, POLLIN, 0},
        {tcpServer, POLLIN, 0},
        {tcpClient, POLLIN, 0},
    };
    poll(sources, 4, UPDATE_INTERVAL);

    if (sources[0].revents)
      readCommands();
    if (sources[1].revents)
      readUdp();
    if (sources[3].revents)
      readTcp();
    if (sources[2].revents)
      acceptTcp();

    update();
  }
}
