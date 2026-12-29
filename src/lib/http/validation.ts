import { z } from 'zod';

/** text which is parsed as JSON */
export const Json = z.string().transform((text, context): unknown => {
  try {
    return JSON.parse(text);
  } catch (error) {
    context.addIssue({ code: 'custom', message: String(error) });

    return z.NEVER;
  }
});
