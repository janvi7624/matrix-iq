import { findUsersByDepartmentName } from './userStore';
import { notifyUsers } from './notificationStore';
import { sendAdminExpenseNoticeEmail } from './email/notifications';

// Moved out of app/api/office-operation-expenses/route.ts — a route file may
// only export HTTP handlers, and submitting a draft from .../[id]/route.ts
// sends this same notice.
// Office Operation Expenses had zero notification of any kind before this —
// same gap Admin Expenses had until earlier today. Mirrors
// notifyAccountsOfAdminExpense in app/api/admin-expenses/route.ts exactly,
// reusing the same email template (its "no manager/HR approval step"
// wording is equally true here).
export async function notifyAccountsOfOfficeExpense(opts: {
  addedByName: string;
  usecase: string;
  amount: number;
  date: string;
  entryId: string;
}): Promise<void> {
  const accountsUsers = await findUsersByDepartmentName('Accounts');
  if (!accountsUsers.length) return;

  const totalStr = `₹${opts.amount.toLocaleString('en-IN', { minimumFractionDigits: 2 })}`;

  await notifyUsers(accountsUsers.map((u) => u.username), {
    title: 'Office operation expense created',
    body: `${opts.usecase} — ${totalStr} logged by ${opts.addedByName}`,
    type: 'office_expense_accounts_notice',
    entityType: 'office_operation_expense',
    entityId: opts.entryId
  });

  await Promise.allSettled(
    accountsUsers.map((u) =>
      sendAdminExpenseNoticeEmail({
        email: u.email, name: u.name || u.username, action: 'created',
        expenseType: opts.usecase, totalAmount: totalStr, employeeNames: [opts.addedByName],
        addedBy: opts.addedByName, date: opts.date
      })
    )
  );
}
