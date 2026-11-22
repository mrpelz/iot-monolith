/* eslint-disable @typescript-eslint/naming-convention */
import { safeAsync } from '@mrpelz/misc-utils/async';
import makeFetchCookie from 'fetch-cookie';

import { logger } from './logging.js';

const NTFY_DEFAULT_TOPIC = 'iot-iot-webinterface-deploy-main-system';
const NTFY_BASE_URL = 'https://ntfy.i.wurstsalat.cloud';

const fetchCookie = makeFetchCookie(fetch);

const log = logger.getInput({ head: 'ntfy' });

export const notify = async (
  title: string,
  message: string,
  tags?: string,
  topic = NTFY_DEFAULT_TOPIC,
): Promise<Response | undefined> => {
  const [error, result] = await safeAsync(
    fetchCookie(`${NTFY_BASE_URL}/${topic}/publish`, {
      credentials: 'include',
      headers: {
        'x-message': message,
        ...(tags && { 'x-tags': tags }),
        'x-title': title,
      },
      method: 'POST',
    }),
  );

  if (error) {
    log.error(
      () => ({
        body: `error calling ntfy @ "${NTFY_BASE_URL}" with topic "${topic}": ${error.message}`,
      }),
      error.stack,
    );

    return undefined;
  }

  return result;
};
