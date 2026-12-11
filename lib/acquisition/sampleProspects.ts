import type { ProspectInput } from './prospectInput';

// Demonstration companies. FICTIONAL: invented names, no real organisation,
// no people, no contact details, websites on the reserved .example TLD (RFC
// 2606), so nothing here can be mistaken for — or reach — a real company.
// Every row is stored with source 'sample' / is_sample = true and is shown
// with a SAMPLE badge everywhere. AI output produced from these rows is real
// model output about fictional input, and is sent under the 'fixture' data
// class.

export const SAMPLE_PREFIX = 'SAMPLE – ';

export const SAMPLE_PROSPECTS: ProspectInput[] = [
  {
    companyName: `${SAMPLE_PREFIX}Lakeview Grand Hotels`,
    website: 'lakeview-grand.example',
    industry: 'Hospitality',
    city: 'Udaipur',
    country: 'India',
    companySize: '201-1000',
    notes: 'Opening a 40-room conference wing next year. Wants modern meeting rooms with video conferencing and digital signage in the lobby.'
  },
  {
    companyName: `${SAMPLE_PREFIX}Brightpath Engineering College`,
    website: 'brightpath-college.example',
    industry: 'Education',
    city: 'Pune',
    country: 'India',
    companySize: '201-1000',
    notes: 'Setting up a robotics and AI lab for final-year students. Asked about interactive panels for 12 classrooms.'
  },
  {
    companyName: `${SAMPLE_PREFIX}Meridian Logistics Park`,
    website: 'meridian-logistics.example',
    industry: 'Warehousing and logistics',
    city: 'Ahmedabad',
    country: 'India',
    companySize: '51-200',
    notes: 'Large visitor flow at the gate; currently uses paper registers for visitor entry.'
  },
  {
    companyName: `${SAMPLE_PREFIX}Saffron Retail Collective`,
    website: '',
    industry: 'Retail',
    city: 'Mumbai',
    country: 'India',
    companySize: '11-50',
    notes: ''
  }
];
