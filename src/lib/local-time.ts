import { epochs } from '@mrpelz/modifiable-date';

/** hour shown by a clock in `timeZone`, from 0 to 23 */
export const getLocalHour = (timeZone: string, date = new Date()): number =>
  Number(
    new Intl.DateTimeFormat('en', {
      hour: 'numeric',
      hourCycle: 'h23',
      timeZone,
    }).format(date),
  );

/**
 * Next time after `after` a clock in `timeZone` turns to `hour`.
 *
 * Only for zones with full hours of difference to UTC. An hour skipped by
 * daylight saving time is skipped here as well.
 */
export const getNextLocalHour = (
  timeZone: string,
  hour: number,
  after = new Date(),
): Date => {
  let time = Math.floor(after.getTime() / epochs.hour) * epochs.hour;

  do {
    time += epochs.hour;
  } while (getLocalHour(timeZone, new Date(time)) !== hour);

  return new Date(time);
};
