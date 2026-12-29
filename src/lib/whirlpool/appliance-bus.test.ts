import { describe, expect, test } from '@jest/globals';

import {
  crc16,
  encodeFrame,
  FrameParser,
  FrameType,
  ParseEventKind,
} from './appliance-bus.js';

const PAYLOAD = Buffer.of(0xed, 0x00, 0x03);
const FRAME = encodeFrame(1, 2, PAYLOAD);

/** frames as their payloads in hex, garbage in brackets */
const parse = (parser: FrameParser, bytes: Buffer) =>
  parser
    .push(bytes)
    .map((event) =>
      event.kind === ParseEventKind.FRAME
        ? event.frame.payload.toString('hex')
        : `[${event.bytes.toString('hex')}]`,
    );

test('crc16 is CRC-16/CCITT-FALSE', () => {
  // the check value every implementation of it has to result in
  expect(crc16(Buffer.from('123456789'))).toBe(0x29b1);
});

test('encodeFrame', () => {
  expect(FRAME.subarray(0, 3)).toEqual(Buffer.of(0xed, 0x12, 0x43));
  expect(crc16(FRAME.subarray(1))).toBe(0);
  expect(() => encodeFrame(1, 2, Buffer.alloc(16))).toThrow(RangeError);
});

describe('FrameParser', () => {
  test('reads a frame', () => {
    expect(new FrameParser().push(FRAME)).toEqual([
      {
        frame: {
          destination: 2,
          payload: PAYLOAD,
          raw: FRAME,
          source: 1,
          type: FrameType.DATA,
        },
        kind: ParseEventKind.FRAME,
      },
    ]);
  });

  test('skips breaks between frames', () => {
    const bytes = Buffer.concat([Buffer.of(0), FRAME, Buffer.of(0), FRAME]);

    expect(parse(new FrameParser(), bytes)).toEqual(['ed0003', 'ed0003']);
  });

  test('puts frames together from single bytes', () => {
    const parser = new FrameParser();
    const events = Array.from(FRAME, (byte) => parse(parser, Buffer.of(byte)));

    expect(events.flat()).toEqual(['ed0003']);
    expect(events.at(-1)).toHaveLength(1);
  });

  test('reports garbage and finds the next frame', () => {
    const bytes = Buffer.concat([Buffer.of(0xaa, 0xbb), FRAME]);

    expect(parse(new FrameParser(), bytes)).toEqual(['[aabb]', 'ed0003']);
  });

  test('does not accept a frame with a wrong checksum', () => {
    const broken = encodeFrame(1, 2, Buffer.of(1, 2, 3));
    broken.writeUInt8(0xff, 4);

    expect(parse(new FrameParser(), Buffer.concat([broken, FRAME]))).toEqual([
      `[${broken.toString('hex')}]`,
      'ed0003',
    ]);
  });

  test('forgets an incomplete frame on reset', () => {
    const parser = new FrameParser();
    parse(parser, FRAME.subarray(0, 4));
    parser.reset();

    expect(parse(parser, FRAME)).toEqual(['ed0003']);
  });
});
