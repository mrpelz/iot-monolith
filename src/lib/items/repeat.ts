import { safeAsync } from '@mrpelz/misc-utils/async';

const ATTEMPTS = 3;

/**
 * Sends a request again if it was not answered, up to three times in total.
 * Tells whether it was answered in the end.
 *
 * Only meant for requests setting a state, as the device may have received the
 * ones before. `isWorthIt` is asked before each repetition.
 */
export const repeatRequest = async (
  request: () => Promise<unknown>,
  isWorthIt: () => boolean,
): Promise<boolean> => {
  for (let attempt = 0; attempt < ATTEMPTS; attempt += 1) {
    if (attempt && !isWorthIt()) return false;

    // eslint-disable-next-line no-await-in-loop
    const [error] = await safeAsync((async () => request())());
    if (!error) return true;
  }

  return false;
};
