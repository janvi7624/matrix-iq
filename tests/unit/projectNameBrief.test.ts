import { describe, it, expect } from 'vitest';
import { projectNameBriefError, PROJECT_BRIEF_MAX } from '../../lib/projectIntake';

describe('projectNameBriefError — mandatory on every new project', () => {
  it('passes when both are filled', () => {
    expect(projectNameBriefError('MeetIQ - Adani', '3 VC meeting rooms for the Ahmedabad office')).toBeNull();
  });

  it('requires the Project Name', () => {
    expect(projectNameBriefError('', 'brief')).toMatch(/Project Name is required/);
    expect(projectNameBriefError('   ', 'brief')).toMatch(/Project Name is required/);
    expect(projectNameBriefError(undefined, 'brief')).toMatch(/Project Name is required/);
  });

  it('requires the Project Brief', () => {
    expect(projectNameBriefError('MeetIQ', '')).toMatch(/Project Brief is required/);
    expect(projectNameBriefError('MeetIQ', '  \n ')).toMatch(/Project Brief is required/);
    expect(projectNameBriefError('MeetIQ', null)).toMatch(/Project Brief is required/);
  });

  it('caps the lengths', () => {
    expect(projectNameBriefError('x'.repeat(256), 'brief')).toMatch(/255 characters/);
    expect(projectNameBriefError('MeetIQ', 'x'.repeat(PROJECT_BRIEF_MAX + 1))).toMatch(/characters or fewer/);
  });
});
