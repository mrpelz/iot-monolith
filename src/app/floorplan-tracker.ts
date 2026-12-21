import { FloorplanTracker } from '../lib/floorplan-tracker.js';
import { logger } from './logging.js';

export const floorplanTracker = new FloorplanTracker({
  logger,
  url: 'wss://floorplan-tracker.rancher.lan.wurstsalat.cloud/automation',
});
