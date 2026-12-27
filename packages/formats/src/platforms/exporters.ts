import type { Platform } from '@negsift/engine';
import type { ExportInput, ExportResult, Exporter } from '../export.ts';
import { amazonExporter, undoAmazonCreates } from './amazon-bulk.ts';
import { googleExporter } from './google-editor.ts';
import { microsoftExporter, undoMicrosoftCreates } from './microsoft-bulk.ts';
import { undoWalmartCreates, walmartExporter } from './walmart-bulk.ts';

export const EXPORTERS: Record<Platform, Exporter> = {
  amazon: amazonExporter,
  walmart: walmartExporter,
  google: googleExporter,
  microsoft: microsoftExporter,
};

/**
 * Undoing things the platform created needs IDs that only exist after the upload.
 * Google matches by name, so its undo file is complete from the start and there is nothing to add here.
 */
export const UNDO_CREATES: Record<Platform, ((input: ExportInput) => ExportResult) | null> = {
  amazon: undoAmazonCreates,
  walmart: undoWalmartCreates,
  google: null,
  microsoft: undoMicrosoftCreates,
};
