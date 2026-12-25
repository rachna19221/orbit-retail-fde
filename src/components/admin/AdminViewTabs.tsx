import { NavLink } from 'react-router-dom';

export function AdminViewTabs() {
  const tabClass = ({ isActive }: { isActive: boolean }) =>
    `px-4 py-2 text-sm font-medium rounded-md transition-colors whitespace-nowrap shrink-0 ${
      isActive
        ? 'bg-white text-[#0B1F3A] shadow-sm'
        : 'text-slate-600 hover:text-[#0B1F3A]'
    }`;

  return (
    <div
      role="tablist"
      aria-label="Admin workspace views"
      className="inline-flex items-center gap-1 rounded-lg bg-slate-200/75 p-1"
    >
      <NavLink to="/admin" end className={tabClass}>
        Ticket Queue
      </NavLink>
      <NavLink to="/admin/overview" className={tabClass}>
        Business Overview
      </NavLink>
    </div>
  );
}
