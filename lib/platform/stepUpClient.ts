'use client';

// Browser side of step-up (docs/enterprise-saas-audit.md §17). A sensitive
// Platform API answers 403 { stepUp: 'required' | 'enroll' | 'password' } when no fresh
// code was given; fetchWithStepUp then opens the step-up dialog (mounted
// once in app/platform/layout.tsx) and, when the person confirms, repeats the
// request once. Without the dialog (or if they cancel) the 403 is returned
// as is, so callers show its message like any other error.

export type StepUpNeed = 'required' | 'enroll' | 'password';
type Opener = (need: StepUpNeed) => Promise<boolean>;

let opener: Opener | null = null;

/** Called by the dialog when it mounts; returns the unregister function. */
export function registerStepUpDialog(fn: Opener): () => void {
  opener = fn;
  return () => {
    if (opener === fn) opener = null;
  };
}

/** The step-up the response asks for, if any. */
export async function stepUpNeeded(response: Response): Promise<StepUpNeed | null> {
  if (response.status !== 403) return null;
  const data = (await response.clone().json().catch(() => null)) as { stepUp?: unknown } | null;
  return data?.stepUp === 'required' || data?.stepUp === 'enroll' || data?.stepUp === 'password' ? data.stepUp : null;
}

export async function fetchWithStepUp(input: RequestInfo | URL, init?: RequestInit): Promise<Response> {
  const response = await fetch(input, init);
  const need = await stepUpNeeded(response);
  if (!need || !opener) return response;
  const confirmed = await opener(need);
  return confirmed ? fetch(input, init) : response;
}
