// Application-source connectors. Client-safe registry.
//
// Only the company website connector is implemented. The others are listed
// so the Connectors screen can show them, and so adding one later is a matter
// of setting `implemented: true` and writing its sync — the database
// (hiring_connectors.type, hiring_applications.source) already accepts them.

export type ConnectorType = 'website' | 'linkedin' | 'naukri' | 'indeed' | 'monster' | 'glassdoor';

export interface ConnectorDefinition {
  type: ConnectorType;
  name: string;
  description: string;
  implemented: boolean;
  /** What a future implementation will need — shown on the "coming soon" card. */
  requirements: string;
}

export const CONNECTOR_DEFINITIONS: readonly ConnectorDefinition[] = [
  {
    type: 'website',
    name: 'Company Website',
    description: 'Publish active jobs on your own website and receive applications directly into MatrixIQ — application links, an embeddable job widget and a secure server API.',
    implemented: true,
    requirements: ''
  },
  {
    type: 'linkedin',
    name: 'LinkedIn',
    description: 'Post jobs to LinkedIn and import applicants.',
    implemented: false,
    requirements: 'LinkedIn Talent Solutions partner access (Job Posting API and Apply Connect).'
  },
  {
    type: 'naukri',
    name: 'Naukri',
    description: 'Sync job postings and responses from Naukri.com.',
    implemented: false,
    requirements: 'A Naukri RMS / employer API subscription and its API credentials.'
  },
  {
    type: 'indeed',
    name: 'Indeed',
    description: 'Publish jobs through an XML feed and receive Indeed Apply submissions.',
    implemented: false,
    requirements: 'An Indeed employer account with Indeed Apply / job sync API approval.'
  },
  {
    type: 'monster',
    name: 'Monster',
    description: 'Post jobs and import applicants from Monster.',
    implemented: false,
    requirements: 'Monster employer API credentials.'
  },
  {
    type: 'glassdoor',
    name: 'Glassdoor',
    description: 'Show your openings on Glassdoor.',
    implemented: false,
    requirements: 'A Glassdoor employer account with job feed access.'
  }
];

export function connectorDefinition(type: string): ConnectorDefinition | undefined {
  return CONNECTOR_DEFINITIONS.find((c) => c.type === type);
}
