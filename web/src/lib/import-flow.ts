/**
 * Which screen comes next in "Use my own floor plan" (docs/LAYOUT-IMPORT.md, Flow). Pure, so the order is
 * unit-tested: upload → (pick a PDF page) → read → proposal when the plan gave its scale, else the scale line.
 */
import { scaleFound } from './import-scale';
import type { PlanResult } from './layoutImport';

export type PlanStepId = 'pages' | 'reading' | 'scale' | 'proposal';

/** After a file is opened: a PDF with more than one page asks which page is the plan. */
export function afterFile(pages: number): 'pages' | 'picture' {
  return pages > 1 ? 'pages' : 'picture';
}

/** After the plan picture is ready: Lumen reads it straight away when the AI is on; else the owner sets the scale to trace. */
export function afterPicture(ai: boolean): 'reading' | 'scale' {
  return ai ? 'reading' : 'scale';
}

/** After a read: the proposal when the scale came from the plan; the scale line when it did not (or the read failed). */
export function afterRead(plan: PlanResult | null): 'proposal' | 'scale' {
  return plan && scaleFound(plan) ? 'proposal' : 'scale';
}

/**
 * After the owner set the scale line: a proposal that is already there is rescaled in the browser (no second AI
 * read, no cost); without one (the read failed) Lumen reads the plan again with the owner's scale.
 */
export function afterScale(hasProposal: boolean): 'rescale' | 'read' {
  return hasProposal ? 'rescale' : 'read';
}
