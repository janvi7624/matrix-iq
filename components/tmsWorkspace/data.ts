// TMS → Projects: a frontend-only demo. Types, labels, sample data and the
// pure helpers (progress, overdue, filtering). Nothing here talks to an API or
// the database; the store (store.ts) keeps everything in localStorage.

export const TASK_STATUSES = ['open', 'in_progress', 'in_review', 'completed', 'on_hold'] as const;
export type TaskStatus = (typeof TASK_STATUSES)[number];
export const TASK_STATUS_LABEL: Record<TaskStatus, string> = {
  open: 'Open',
  in_progress: 'In Progress',
  in_review: 'In Review',
  completed: 'Completed',
  on_hold: 'On Hold'
};

export const PRIORITIES = ['low', 'medium', 'high', 'critical'] as const;
export type Priority = (typeof PRIORITIES)[number];
export const PRIORITY_LABEL: Record<Priority, string> = { low: 'Low', medium: 'Medium', high: 'High', critical: 'Critical' };
export const PRIORITY_RANK: Record<Priority, number> = { low: 0, medium: 1, high: 2, critical: 3 };

export const PROJECT_STATUSES = ['planning', 'active', 'on_hold', 'completed', 'cancelled'] as const;
export type ProjectStatus = (typeof PROJECT_STATUSES)[number];
export const PROJECT_STATUS_LABEL: Record<ProjectStatus, string> = {
  planning: 'Planning',
  active: 'Active',
  on_hold: 'On Hold',
  completed: 'Completed',
  cancelled: 'Cancelled'
};

export const PROJECT_COLORS = ['#257de0', '#0f9d76', '#d9480f', '#7048e8', '#c2255c', '#1098ad', '#e67700', '#495057'];

export interface Employee {
  id: string;
  name: string;
  title: string;
  department: string;
}

export interface Subtask {
  id: string;
  title: string;
  done: boolean;
}

export interface TaskComment {
  id: string;
  author: string;
  body: string;
  at: string;
}

export interface Task {
  id: string;
  projectId: string;
  key: string;
  title: string;
  description: string;
  assigneeId: string | null;
  startDate: string; // YYYY-MM-DD
  dueDate: string; // YYYY-MM-DD
  priority: Priority;
  status: TaskStatus;
  tags: string[];
  subtasks: Subtask[];
  comments: TaskComment[];
  order: number;
  createdAt: string;
  updatedAt: string;
}

export interface Project {
  id: string;
  code: string;
  name: string;
  description: string;
  client: string;
  ownerId: string;
  memberIds: string[];
  status: ProjectStatus;
  priority: Priority;
  startDate: string;
  endDate: string;
  tags: string[];
  color: string;
  createdAt: string;
  updatedAt: string;
}

export interface Activity {
  id: string;
  projectId: string;
  taskId: string | null;
  actor: string;
  text: string;
  at: string;
}

export interface WorkspaceState {
  version: 1;
  employees: Employee[];
  projects: Project[];
  tasks: Task[];
  activities: Activity[];
  counters: { project: number; task: number };
}

// ---------------------------------------------------------------- helpers

export const uid = (prefix: string) => `${prefix}_${Math.random().toString(36).slice(2, 10)}${Date.now().toString(36).slice(-4)}`;

export function isoDay(d: Date): string {
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

export function todayIso(): string {
  return isoDay(new Date());
}

export function addDays(iso: string, days: number): string {
  const d = parseDay(iso);
  d.setDate(d.getDate() + days);
  return isoDay(d);
}

export function parseDay(iso: string): Date {
  const [y, m, d] = iso.split('-').map(Number);
  return new Date(y, (m || 1) - 1, d || 1);
}

export function daysBetween(a: string, b: string): number {
  return Math.round((parseDay(b).getTime() - parseDay(a).getTime()) / 86_400_000);
}

export function formatDay(iso: string | null | undefined): string {
  if (!iso) return '—';
  return parseDay(iso).toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric' });
}

export function formatShortDay(iso: string): string {
  return parseDay(iso).toLocaleDateString('en-IN', { day: 'numeric', month: 'short' });
}

export function relativeTime(at: string): string {
  const diff = Date.now() - new Date(at).getTime();
  const min = Math.round(diff / 60_000);
  if (min < 1) return 'just now';
  if (min < 60) return `${min} min ago`;
  const h = Math.round(min / 60);
  if (h < 24) return `${h} h ago`;
  const d = Math.round(h / 24);
  if (d < 30) return `${d} day${d === 1 ? '' : 's'} ago`;
  return new Date(at).toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric' });
}

export function initials(name: string): string {
  return name
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((p) => p[0]?.toUpperCase())
    .join('');
}

/** Progress is never typed in: it is the share of the project's tasks that are completed. */
export function projectProgress(tasks: readonly Task[]): number {
  if (!tasks.length) return 0;
  return Math.round((tasks.filter((t) => t.status === 'completed').length / tasks.length) * 100);
}

export function isTaskOverdue(t: Task, today = todayIso()): boolean {
  return t.status !== 'completed' && t.dueDate < today;
}

export function isProjectOverdue(p: Project, today = todayIso()): boolean {
  return p.status !== 'completed' && p.status !== 'cancelled' && p.endDate < today;
}

export function parseTags(raw: string): string[] {
  return [...new Set(raw.split(',').map((t) => t.trim()).filter(Boolean))].slice(0, 12);
}

export interface TaskFilters {
  q: string;
  status: TaskStatus | '';
  priority: Priority | '';
  assigneeId: string;
  tag: string;
}

export const EMPTY_TASK_FILTERS: TaskFilters = { q: '', status: '', priority: '', assigneeId: '', tag: '' };

export type TaskSort = 'order' | 'due_asc' | 'due_desc' | 'priority' | 'title' | 'updated';

export function filterTasks(tasks: readonly Task[], f: TaskFilters, employees: readonly Employee[]): Task[] {
  const q = f.q.trim().toLowerCase();
  const nameOf = (id: string | null) => employees.find((e) => e.id === id)?.name.toLowerCase() ?? '';
  return tasks.filter(
    (t) =>
      (!f.status || t.status === f.status) &&
      (!f.priority || t.priority === f.priority) &&
      (!f.assigneeId || (f.assigneeId === 'none' ? !t.assigneeId : t.assigneeId === f.assigneeId)) &&
      (!f.tag || t.tags.includes(f.tag)) &&
      (!q || t.title.toLowerCase().includes(q) || t.key.toLowerCase().includes(q) || t.description.toLowerCase().includes(q) || nameOf(t.assigneeId).includes(q) || t.tags.some((g) => g.toLowerCase().includes(q)))
  );
}

export function sortTasks(tasks: readonly Task[], sort: TaskSort): Task[] {
  const list = [...tasks];
  switch (sort) {
    case 'due_asc':
      return list.sort((a, b) => a.dueDate.localeCompare(b.dueDate));
    case 'due_desc':
      return list.sort((a, b) => b.dueDate.localeCompare(a.dueDate));
    case 'priority':
      return list.sort((a, b) => PRIORITY_RANK[b.priority] - PRIORITY_RANK[a.priority] || a.dueDate.localeCompare(b.dueDate));
    case 'title':
      return list.sort((a, b) => a.title.localeCompare(b.title));
    case 'updated':
      return list.sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
    default:
      return list.sort((a, b) => a.order - b.order);
  }
}

// ---------------------------------------------------------------- sample data

const EMPLOYEES: Employee[] = [
  { id: 'emp_aarav', name: 'Aarav Mehta', title: 'Technical Manager', department: 'Robotics' },
  { id: 'emp_priya', name: 'Priya Nair', title: 'Team Lead — Embedded', department: 'Robotics' },
  { id: 'emp_rohan', name: 'Rohan Kulkarni', title: 'Senior Engineer', department: 'AI' },
  { id: 'emp_sneha', name: 'Sneha Iyer', title: 'ML Engineer', department: 'AI' },
  { id: 'emp_vikram', name: 'Vikram Singh', title: 'AV Systems Engineer', department: 'AV' },
  { id: 'emp_ananya', name: 'Ananya Rao', title: 'UI/UX Designer', department: 'R&D' },
  { id: 'emp_karthik', name: 'Karthik Reddy', title: 'Firmware Engineer', department: 'Robotics' },
  { id: 'emp_meera', name: 'Meera Joshi', title: 'QA Engineer', department: 'R&D' },
  { id: 'emp_arjun', name: 'Arjun Patel', title: 'Field Technician', department: 'AV' },
  { id: 'emp_divya', name: 'Divya Sharma', title: 'Project Coordinator', department: 'R&D' }
];

interface SeedTask {
  title: string;
  description: string;
  assignee: string | null;
  start: number; // days from project start
  length: number;
  priority: Priority;
  status: TaskStatus;
  tags: string[];
  subtasks?: [string, boolean][];
  comments?: [string, string][];
}

interface SeedProject {
  code: string;
  name: string;
  description: string;
  client: string;
  owner: string;
  members: string[];
  status: ProjectStatus;
  priority: Priority;
  startOffset: number; // days from today
  length: number;
  tags: string[];
  tasks: SeedTask[];
}

const SEED: SeedProject[] = [
  {
    code: 'PRJ-101',
    name: 'Warehouse AMR Fleet Rollout',
    description: 'Deploy 12 autonomous mobile robots for pallet movement at the Bhiwandi warehouse, including mapping, fleet manager integration with the client WMS, and operator training.',
    client: 'Sahyadri Logistics Pvt Ltd',
    owner: 'emp_aarav',
    members: ['emp_aarav', 'emp_priya', 'emp_karthik', 'emp_rohan', 'emp_meera', 'emp_arjun'],
    status: 'active',
    priority: 'critical',
    startOffset: -40,
    length: 75,
    tags: ['Robotics', 'Warehouse'],
    tasks: [
      { title: 'Site survey and floor mapping', description: 'LiDAR scan of the 40,000 sq ft floor and marking of no-go zones with the facility manager.', assignee: 'emp_arjun', start: 0, length: 6, priority: 'high', status: 'completed', tags: ['Survey'], subtasks: [['Collect CAD drawings', true], ['LiDAR scan aisles A–F', true], ['Mark charging docks', true]] },
      { title: 'Fleet manager ↔ WMS integration', description: 'REST integration between the fleet manager and the client WMS for pick tasks and pallet IDs.', assignee: 'emp_rohan', start: 8, length: 20, priority: 'critical', status: 'in_progress', tags: ['Integration', 'Software'], subtasks: [['Agree API contract', true], ['Task dispatch endpoint', true], ['Pallet status callbacks', false], ['Retry and error queue', false]], comments: [['Priya Nair', 'The WMS sandbox is up now, credentials shared on email.'], ['Rohan Kulkarni', 'Dispatch is working end to end; callbacks next.']] },
      { title: 'Charging dock installation', description: 'Install and commission 4 auto-charging docks with dedicated power lines.', assignee: 'emp_arjun', start: 12, length: 8, priority: 'high', status: 'completed', tags: ['Hardware'] },
      { title: 'Safety scanner configuration', description: 'Configure protective and warning fields per zone; validate stopping distance at full payload.', assignee: 'emp_karthik', start: 22, length: 10, priority: 'critical', status: 'in_review', tags: ['Safety'], subtasks: [['Zone field profiles', true], ['Stopping distance test', true], ['Sign-off checklist', false]] },
      { title: 'Traffic rules and intersection logic', description: 'Define one-way aisles, waiting points and priority rules at the four main intersections.', assignee: 'emp_priya', start: 30, length: 12, priority: 'high', status: 'in_progress', tags: ['Software'] },
      { title: 'Load testing with 12 robots', description: 'Run a full shift simulation at peak volume and record throughput and blocking events.', assignee: 'emp_meera', start: 44, length: 7, priority: 'high', status: 'open', tags: ['QA'] },
      { title: 'Operator training sessions', description: 'Two batches of training for shift supervisors and forklift operators.', assignee: 'emp_priya', start: 55, length: 5, priority: 'medium', status: 'open', tags: ['Training'] },
      { title: 'Go-live and hypercare', description: 'Go-live with on-site support for the first two weeks.', assignee: 'emp_aarav', start: 62, length: 13, priority: 'critical', status: 'open', tags: ['Go-live'] }
    ]
  },
  {
    code: 'PRJ-102',
    name: 'Retail Footfall Analytics (Vision AI)',
    description: 'Camera-based footfall, dwell time and heatmap analytics for 8 stores, with a cloud dashboard for the retail operations team.',
    client: 'UrbanCart Retail',
    owner: 'emp_rohan',
    members: ['emp_rohan', 'emp_sneha', 'emp_ananya', 'emp_meera', 'emp_divya'],
    status: 'active',
    priority: 'high',
    startOffset: -55,
    length: 70,
    tags: ['AI', 'Retail'],
    tasks: [
      { title: 'Camera placement plan for 8 stores', description: 'Field-of-view planning so entrances and key aisles are covered without blind spots.', assignee: 'emp_divya', start: 0, length: 7, priority: 'medium', status: 'completed', tags: ['Planning'] },
      { title: 'People detection model fine-tuning', description: 'Fine-tune the detector on store footage; target mAP 0.85 at 15 FPS on the edge box.', assignee: 'emp_sneha', start: 5, length: 21, priority: 'critical', status: 'completed', tags: ['ML'], subtasks: [['Label 6,000 frames', true], ['Train and evaluate', true], ['Quantise for edge', true]] },
      { title: 'Re-identification across cameras', description: 'Avoid double counting when a shopper walks between camera zones.', assignee: 'emp_sneha', start: 26, length: 18, priority: 'high', status: 'in_progress', tags: ['ML'], comments: [['Sneha Iyer', 'Accuracy is at 91% on the pilot store; tuning thresholds for crowded hours.']] },
      { title: 'Heatmap dashboard design', description: 'Dashboard wireframes and visual design for footfall, dwell and conversion.', assignee: 'emp_ananya', start: 20, length: 12, priority: 'medium', status: 'completed', tags: ['Design'] },
      { title: 'Dashboard build and API', description: 'Build the dashboard and the aggregation API.', assignee: 'emp_rohan', start: 34, length: 20, priority: 'high', status: 'in_progress', tags: ['Software'] },
      { title: 'Privacy review (no face storage)', description: 'Confirm only anonymous counts leave the store and document it for the client legal team.', assignee: 'emp_divya', start: 40, length: 6, priority: 'high', status: 'on_hold', tags: ['Compliance'], comments: [['Divya Sharma', 'Waiting for the client legal team to share their template.']] },
      { title: 'Pilot acceptance test', description: 'Compare counts against manual counting for 3 days at the pilot store.', assignee: 'emp_meera', start: 52, length: 8, priority: 'high', status: 'open', tags: ['QA'] }
    ]
  },
  {
    code: 'PRJ-103',
    name: 'Boardroom AV Upgrade — HQ',
    description: 'Upgrade of 6 meeting rooms and the main boardroom with video conferencing, wireless presentation and room booking panels.',
    client: 'Kavya Finserv Ltd',
    owner: 'emp_vikram',
    members: ['emp_vikram', 'emp_arjun', 'emp_meera'],
    status: 'completed',
    priority: 'medium',
    startOffset: -90,
    length: 45,
    tags: ['AV', 'Corporate'],
    tasks: [
      { title: 'Room acoustics assessment', description: 'Measure reverberation and noise; recommend panels.', assignee: 'emp_vikram', start: 0, length: 5, priority: 'medium', status: 'completed', tags: ['Survey'] },
      { title: 'Equipment procurement', description: 'Cameras, DSPs, ceiling mics, displays and booking panels.', assignee: 'emp_vikram', start: 5, length: 14, priority: 'high', status: 'completed', tags: ['Procurement'] },
      { title: 'Installation — 6 meeting rooms', description: 'Mounting, cabling and rack build.', assignee: 'emp_arjun', start: 18, length: 14, priority: 'high', status: 'completed', tags: ['Installation'] },
      { title: 'Boardroom DSP tuning', description: 'Echo cancellation and mic gating for the 20-seat boardroom.', assignee: 'emp_vikram', start: 30, length: 5, priority: 'high', status: 'completed', tags: ['Tuning'] },
      { title: 'User acceptance and handover', description: 'Walkthrough with the admin team and handover documents.', assignee: 'emp_meera', start: 38, length: 7, priority: 'medium', status: 'completed', tags: ['Handover'] }
    ]
  },
  {
    code: 'PRJ-104',
    name: 'Hospital Delivery Robot Pilot',
    description: 'Pilot of two indoor delivery robots carrying medicines and samples between pharmacy, labs and three wards, with lift integration.',
    client: 'Sanjeevani Multispeciality Hospital',
    owner: 'emp_priya',
    members: ['emp_priya', 'emp_karthik', 'emp_ananya', 'emp_meera'],
    status: 'active',
    priority: 'high',
    startOffset: -70,
    length: 60,
    tags: ['Robotics', 'Healthcare'],
    tasks: [
      { title: 'Lift controller integration', description: 'Robot calls and rides lifts via the lift vendor IoT gateway.', assignee: 'emp_karthik', start: 10, length: 25, priority: 'critical', status: 'in_progress', tags: ['Integration'], comments: [['Karthik Reddy', 'Lift vendor delayed the gateway firmware by two weeks.']] },
      { title: 'Secure drawer access with staff PIN', description: 'PIN and RFID unlock for drawers carrying controlled medicines.', assignee: 'emp_karthik', start: 5, length: 15, priority: 'high', status: 'completed', tags: ['Firmware'] },
      { title: 'Nurse station tablet app', description: 'Simple app to send and track deliveries from the nurse station.', assignee: 'emp_ananya', start: 15, length: 20, priority: 'medium', status: 'in_review', tags: ['App'] },
      { title: 'Ward route mapping', description: 'Map routes for pharmacy, two labs and three wards, including night-time routes.', assignee: 'emp_priya', start: 0, length: 10, priority: 'medium', status: 'completed', tags: ['Survey'] },
      { title: 'Infection-control review', description: 'Cleaning procedure and material review with the hospital infection-control team.', assignee: 'emp_meera', start: 30, length: 10, priority: 'high', status: 'open', tags: ['Compliance'] },
      { title: '30-day pilot report', description: 'Deliveries per day, average time saved and incidents.', assignee: 'emp_priya', start: 45, length: 15, priority: 'medium', status: 'open', tags: ['Report'] }
    ]
  },
  {
    code: 'PRJ-105',
    name: 'Smart Classroom Kits — Phase 2',
    description: 'Interactive displays, document cameras and lecture capture for 40 classrooms across 4 campuses.',
    client: 'Vidyanidhi Education Trust',
    owner: 'emp_vikram',
    members: ['emp_vikram', 'emp_arjun', 'emp_divya'],
    status: 'planning',
    priority: 'medium',
    startOffset: 10,
    length: 90,
    tags: ['AV', 'Education'],
    tasks: [
      { title: 'Campus-wise BOM finalisation', description: 'Confirm quantities per campus from the phase 1 learnings.', assignee: 'emp_divya', start: 0, length: 10, priority: 'high', status: 'open', tags: ['Planning'] },
      { title: 'Vendor quotes for displays', description: 'Three quotes for 75" interactive displays.', assignee: 'emp_vikram', start: 3, length: 10, priority: 'medium', status: 'open', tags: ['Procurement'] },
      { title: 'Installation schedule with campuses', description: 'Install during exam breaks only.', assignee: 'emp_divya', start: 12, length: 6, priority: 'medium', status: 'open', tags: ['Planning'] },
      { title: 'Teacher training plan', description: 'Training plan and quick-start cards for teachers.', assignee: null, start: 60, length: 15, priority: 'low', status: 'open', tags: ['Training'] }
    ]
  },
  {
    code: 'PRJ-106',
    name: 'Factory Predictive Maintenance',
    description: 'Vibration and temperature sensors on 30 CNC machines with an anomaly model that warns before spindle failure.',
    client: 'Precitech Components',
    owner: 'emp_rohan',
    members: ['emp_rohan', 'emp_sneha', 'emp_karthik', 'emp_arjun'],
    status: 'on_hold',
    priority: 'medium',
    startOffset: -60,
    length: 50,
    tags: ['AI', 'Manufacturing', 'IoT'],
    tasks: [
      { title: 'Sensor installation on 30 machines', description: 'Mount vibration and temperature sensors on spindle housings.', assignee: 'emp_arjun', start: 0, length: 12, priority: 'high', status: 'completed', tags: ['Installation'] },
      { title: 'Data pipeline to the cloud', description: 'Edge gateway buffering and upload every 5 minutes.', assignee: 'emp_karthik', start: 8, length: 14, priority: 'high', status: 'completed', tags: ['IoT'] },
      { title: 'Anomaly model training', description: 'Train on 8 weeks of normal data.', assignee: 'emp_sneha', start: 22, length: 20, priority: 'high', status: 'on_hold', tags: ['ML'], comments: [['Rohan Kulkarni', 'On hold until the client shares failure logs from their maintenance system.']] },
      { title: 'Alert rules and escalation', description: 'Alert thresholds and WhatsApp escalation to the maintenance head.', assignee: 'emp_rohan', start: 35, length: 10, priority: 'medium', status: 'open', tags: ['Software'] }
    ]
  },
  {
    code: 'PRJ-107',
    name: 'Experience Centre Interactive Wall',
    description: 'Gesture-controlled 8 m video wall for the client experience centre, with content management.',
    client: 'Nexora Realty',
    owner: 'emp_ananya',
    members: ['emp_ananya', 'emp_vikram', 'emp_rohan', 'emp_meera'],
    status: 'active',
    priority: 'medium',
    startOffset: -35,
    length: 30,
    tags: ['AV', 'Experience'],
    tasks: [
      { title: 'Content storyboards', description: 'Storyboards for the project walkthrough, amenities and location sections.', assignee: 'emp_ananya', start: 0, length: 8, priority: 'medium', status: 'completed', tags: ['Design'] },
      { title: 'Video wall processor setup', description: 'Configure the 4x2 wall and colour calibration.', assignee: 'emp_vikram', start: 6, length: 6, priority: 'high', status: 'completed', tags: ['AV'] },
      { title: 'Gesture tracking integration', description: 'Depth camera gesture tracking for swipe and select.', assignee: 'emp_rohan', start: 10, length: 14, priority: 'high', status: 'in_progress', tags: ['Software'] },
      { title: 'CMS for sales team updates', description: 'Let the sales team swap images and pricing without our help.', assignee: 'emp_rohan', start: 18, length: 10, priority: 'medium', status: 'open', tags: ['Software'] },
      { title: 'Launch event rehearsal', description: 'Full rehearsal with the client marketing team.', assignee: 'emp_meera', start: 27, length: 2, priority: 'critical', status: 'open', tags: ['Go-live'] }
    ]
  }
];

/** Builds the sample workspace, dated around today so overdue, current and upcoming work all show. */
export function buildSeedState(now: Date = new Date()): WorkspaceState {
  const today = isoDay(now);
  const projects: Project[] = [];
  const tasks: Task[] = [];
  const activities: Activity[] = [];
  const nameOf = (id: string | null) => EMPLOYEES.find((e) => e.id === id)?.name ?? 'Someone';
  let taskCounter = 0;

  SEED.forEach((sp, pi) => {
    const id = `prj_${sp.code.toLowerCase().replace(/[^a-z0-9]/g, '')}`;
    const start = addDays(today, sp.startOffset);
    const created = new Date(now.getTime() - Math.max(1, -sp.startOffset + 5) * 86_400_000).toISOString();
    projects.push({
      id,
      code: sp.code,
      name: sp.name,
      description: sp.description,
      client: sp.client,
      ownerId: sp.owner,
      memberIds: sp.members,
      status: sp.status,
      priority: sp.priority,
      startDate: start,
      endDate: addDays(start, sp.length),
      tags: sp.tags,
      color: PROJECT_COLORS[pi % PROJECT_COLORS.length],
      createdAt: created,
      updatedAt: created
    });
    activities.push({ id: uid('act'), projectId: id, taskId: null, actor: nameOf(sp.owner), text: `created the project ${sp.name}`, at: created });

    sp.tasks.forEach((st, ti) => {
      taskCounter += 1;
      const tStart = addDays(start, st.start);
      const tDue = addDays(tStart, st.length);
      // Activity times: spread across the past, never in the future.
      const touched = new Date(Math.min(now.getTime() - (ti + 1) * 3_600_000 * (pi + 2), parseDay(tStart).getTime() + 86_400_000)).toISOString();
      const taskId = `tsk_${taskCounter}`;
      tasks.push({
        id: taskId,
        projectId: id,
        key: `${sp.code}-T${ti + 1}`,
        title: st.title,
        description: st.description,
        assigneeId: st.assignee,
        startDate: tStart,
        dueDate: tDue,
        priority: st.priority,
        status: st.status,
        tags: st.tags,
        subtasks: (st.subtasks ?? []).map(([title, done]) => ({ id: uid('sub'), title, done })),
        comments: (st.comments ?? []).map(([author, body], ci) => ({ id: uid('cmt'), author, body, at: new Date(new Date(touched).getTime() + (ci + 1) * 1_800_000).toISOString() })),
        order: ti,
        createdAt: created,
        updatedAt: touched
      });
      if (st.status !== 'open') {
        activities.push({
          id: uid('act'),
          projectId: id,
          taskId,
          actor: nameOf(st.assignee),
          text: st.status === 'completed' ? `completed ${st.title}` : `moved ${st.title} to ${TASK_STATUS_LABEL[st.status]}`,
          at: touched
        });
      }
    });
  });

  activities.sort((a, b) => b.at.localeCompare(a.at));
  return { version: 1, employees: EMPLOYEES, projects, tasks, activities, counters: { project: 107, task: taskCounter } };
}
