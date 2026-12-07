import { isDirectReportOf } from '@/lib/reportingManagers';
import { NextRequest, NextResponse } from 'next/server';
import { getViewerContext } from '@/lib/viewerContext';
import { travelScheduleStore, sanitizeCoTravellers, sanitizeHotelAccommodation } from '@/lib/travelScheduleStore';
import { listAuditLog } from '@/lib/auditLogStore';
import { apiErrorResponse } from '@/lib/apiError';
import { listDepartmentManagers } from '@/lib/departmentStore';
import { findUserByUsername, findUsersByDepartmentName } from '@/lib/userStore';
import { TravelScheduleRecord } from '@/lib/types';

// findById() (unlike list()) has no built-in scoping, so GET needs its own
// authorization check — mirrors who's allowed to act on the record at any
// stage of its lifecycle (manager-decide/hr-review/admin-decide/etc.), plus
// the creator and any co-travellers, so nobody else can read another
// employee's travel details (hotel, advance amount, remarks) by id.
async function canViewTravelRequest(
  viewer: { username: string; userId: string; role: string; isPrivileged: boolean },
  record: TravelScheduleRecord
): Promise<boolean> {
  if (viewer.isPrivileged || viewer.role === 'admin' || viewer.role === 'superadmin') return true;
  if (record.created_by === viewer.username) return true;
  if (Array.isArray(record.companion_ids) && record.companion_ids.includes(viewer.userId)) return true;

  const allManagers = await listDepartmentManagers();
  const isManagerOf = (dept: string) => (allManagers[dept] || []).some((m) => m.username === viewer.username);
  if (isManagerOf('HR') || isManagerOf('Admin') || isManagerOf('Administration')) return true;

  const accountsDeptUsers = await findUsersByDepartmentName('Accounts');
  if (accountsDeptUsers.some((u) => u.username === viewer.username) || isManagerOf('Accounts')) return true;

  const creator = await findUserByUsername(record.created_by);
  if (creator?.department && isManagerOf(creator.department)) return true;
  // The creator's reporting manager (e.g. Mahendra for Ajay) is the person
  // the request is routed to for approval (approversFor) — they were being
  // notified about a request they then got "Not authorized" opening.
  if (creator?.id && (await isDirectReportOf(viewer.userId, creator.id))) return true;

  return false;
}

export async function GET(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const viewer = await getViewerContext(request);
  if (!viewer) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });

  const { id } = await params;
  try {
    const record = await travelScheduleStore.findById(id);
    if (!record) return NextResponse.json({ error: 'Travel request not found' }, { status: 404 });
    if (!(await canViewTravelRequest(viewer, record))) {
      return NextResponse.json({ error: 'Not authorized to view this request' }, { status: 403 });
    }
    const auditHistory = await listAuditLog('travel_schedule', id);
    return NextResponse.json({ ...record, audit_history: auditHistory });
  } catch (error) {
    return apiErrorResponse(error);
  }
}

export async function PUT(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const viewer = await getViewerContext(request);
  if (!viewer) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });

  const { id } = await params;
  const body = await request.json().catch(() => null);
  if (!body) return NextResponse.json({ error: 'Invalid request body' }, { status: 400 });

  try {
    const existing = await travelScheduleStore.findById(id);
    if (!existing) return NextResponse.json({ error: 'Travel request not found' }, { status: 404 });
    if (existing.status !== 'draft' && existing.status !== 'changes_requested') {
      return NextResponse.json({ error: 'Can only edit draft or change-requested entries' }, { status: 400 });
    }
    if (existing.created_by !== viewer.username && !viewer.isPrivileged) {
      return NextResponse.json({ error: 'Not authorized to edit this request' }, { status: 403 });
    }

    const patch: Record<string, unknown> = {};
    if (typeof body.origin === 'string') patch.origin = body.origin.trim();
    if (typeof body.destination === 'string') patch.destination = body.destination.trim();
    if (typeof body.startDate === 'string') patch.start_date = body.startDate;
    if (typeof body.endDate === 'string') patch.end_date = body.endDate;
    {
      const start = (patch.start_date as string | undefined) ?? existing.start_date;
      const end = (patch.end_date as string | undefined) ?? existing.end_date;
      if (start && end && end < start) {
        return NextResponse.json({ error: 'Departure date cannot be before the arrival date' }, { status: 400 });
      }
    }
    if (typeof body.requiredArrivalTime === 'string') patch.required_arrival_time = body.requiredArrivalTime;
    if (typeof body.expectedDepartureTime === 'string') patch.expected_departure_time = body.expectedDepartureTime;
    if (typeof body.purpose === 'string') patch.purpose = body.purpose.trim();
    if (typeof body.purposeOther === 'string') patch.purpose_other = body.purposeOther.trim();
    if (typeof body.modeOfTravel === 'string') patch.mode_of_travel = body.modeOfTravel.trim();
    if (typeof body.linkedClient === 'string') patch.linked_client = body.linkedClient.trim();
    if (Array.isArray(body.projectIds)) {
      const projectIds = body.projectIds.filter((v: unknown): v is string => typeof v === 'string' && v.trim().length > 0);
      patch.project_ids = projectIds;
      patch.project_id = projectIds[0] || '';
    } else if (typeof body.projectId === 'string') {
      patch.project_id = body.projectId;
    }
    if (typeof body.travelSuggestion === 'string') patch.travel_suggestion = body.travelSuggestion.trim();
    if (Array.isArray(body.companionIds)) patch.companion_ids = body.companionIds.filter((v: unknown) => typeof v === 'string');
    if (body.coTravellers !== undefined) patch.co_travellers = sanitizeCoTravellers(body.coTravellers);
    if (body.hotelAccommodation !== undefined) patch.hotel_accommodation = sanitizeHotelAccommodation(body.hotelAccommodation);
    // advanceRequest is ignored — no Advance Policy (2026-11-14). Existing records keep their history.

    const updated = await travelScheduleStore.update(id, patch as never);
    return NextResponse.json(updated);
  } catch (error) {
    return apiErrorResponse(error);
  }
}

export async function DELETE(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const viewer = await getViewerContext(request);
  if (!viewer) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });

  const { id } = await params;
  try {
    const existing = await travelScheduleStore.findById(id);
    if (!existing) return NextResponse.json({ error: 'Travel entry not found' }, { status: 404 });

    const isAdmin = viewer.role === 'admin' || viewer.role === 'superadmin';
    if (!isAdmin) {
      return NextResponse.json({ error: 'Only admins can delete travel requests' }, { status: 403 });
    }

    const deleted = await travelScheduleStore.remove(id, true);
    if (!deleted) return NextResponse.json({ error: 'Could not delete' }, { status: 500 });
    return NextResponse.json({ ok: true });
  } catch (error) {
    return apiErrorResponse(error);
  }
}
