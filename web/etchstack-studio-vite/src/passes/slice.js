/**
 * Slice dispatcher — source `sliceLayers` entry (etchstack HTML 1625–1626).
 * Artist mode routes to the pass-order engine; every other dither mode uses
 * per-layer threshold/band slicing. D-29: hand-painted layer edits (draw /
 * erase) are applied on top of whichever engine ran.
 */
import { state } from '../state/state.js';
import { sliceThreshold } from './slice-threshold.js';
import { sliceLayersArtist } from './slice-artist.js';
import { applyLayerEdits } from './apply-layer-edits.js';

export function sliceLayers() {
  if (state.dither === 'artist') sliceLayersArtist();
  else sliceThreshold();
  applyLayerEdits();
}