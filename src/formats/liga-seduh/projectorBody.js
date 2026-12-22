// Liga Seduh's projector body: a thin binding of its screens to core/stageBody.js (one display kept across payloads,
// released when the session ends). `options` ({ brand }) must be passed through (core/brandDoor.js).
import { createStageBody } from '../../core/stageBody.js';
import { selectLigaScreen, ligaBand, hasLigaProjectorContent } from './projectorScreens.js';

export function createLigaProjectorBody(options = {}) {
  return createStageBody({
    selectScreen: selectLigaScreen,
    bandFor: ligaBand,
    hasContent: hasLigaProjectorContent,
    ...options,
  });
}
