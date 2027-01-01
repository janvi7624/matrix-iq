'use client';

import { useRouter, useSearchParams } from 'next/navigation';
import SegmentedToggle from './ui/SegmentedToggle';
import MyTasksView from './MyTasksView';
import TeamTasksView from './TeamTasksView';

// Workspace › Tasks: My Tasks and Team Tasks on one page, the same way Daily
// Report carries Team Daily Reports. The module keys stay separate in Module
// Manager and every /api/my-tasks and /api/team-tasks check is unchanged; the
// Team tab is only offered when the server resolved the team-tasks rule for
// this person (teamTasksViewerFor). Hiding it is a courtesy: the team API
// still refuses anyone it should.
//
// The tab lives in the URL (?tab=team) so it is linkable and survives a
// refresh; /team-tasks redirects here with it.

type Tab = 'mine' | 'team';

interface TasksPageViewProps {
  currentUser: { username: string; name: string };
  /** Null when Team Tasks is not open to this person. */
  team: React.ComponentProps<typeof TeamTasksView>['currentUser'] | null;
}

export default function TasksPageView({ currentUser, team }: TasksPageViewProps) {
  const router = useRouter();
  const searchParams = useSearchParams();
  const tab: Tab = team && searchParams.get('tab') === 'team' ? 'team' : 'mine';

  const switcher = team ? (
    <div style={{ display: 'flex', alignItems: 'center', gap: 12, marginBottom: 12, flex: 'none' }}>
      <SegmentedToggle<Tab>
        value={tab}
        onChange={(next) => router.replace(next === 'team' ? '/my-tasks?tab=team' : '/my-tasks', { scroll: false })}
        options={[
          { value: 'mine', label: 'My Tasks' },
          { value: 'team', label: 'Team Tasks' }
        ]}
      />
    </div>
  ) : undefined;

  return tab === 'team' && team ? <TeamTasksView currentUser={team} switcher={switcher} /> : <MyTasksView currentUser={currentUser} switcher={switcher} />;
}
