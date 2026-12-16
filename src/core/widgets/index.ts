import { checklistWidgetPlugin } from './detectors/checklist-detector';
import { scheduleWidgetPlugin } from './detectors/schedule-detector';
import type { WidgetDetectorPlugin } from './registry';

export * from './types';
export * from './registry';
export * from './widget-mutations';
export { checklistWidgetPlugin } from './detectors/checklist-detector';
export { scheduleWidgetPlugin } from './detectors/schedule-detector';

/**
 * Default registered micro-widget plugins.
 * To add a new everyday widget in the future (e.g., Quick-Copy Fact, IOU Tracker,
 * Health Log), create a detector implementing `WidgetDetectorPlugin`, add it here,
 * and register its visual card in `src/ui/widgets/WidgetRendererRegistry.tsx`.
 */
export const DEFAULT_WIDGET_PLUGINS: readonly WidgetDetectorPlugin<any, any>[] = [
  scheduleWidgetPlugin,
  checklistWidgetPlugin,
];
