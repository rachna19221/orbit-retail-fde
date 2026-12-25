import type { Agent } from '../types/models';

export const SUPPORT_AGENTS: readonly Agent[] = [
  { id: 'AGT-01', name: 'Priya Nair', roleTitle: 'Senior Support Specialist', specialty: 'Order Issues', initials: 'PN' },
  { id: 'AGT-02', name: 'Arjun Mehta', roleTitle: 'Logistics Coordinator', specialty: 'Delivery Issues', initials: 'AM' },
  { id: 'AGT-03', name: 'Maya Chen', roleTitle: 'Account Access Lead', specialty: 'Login Issues', initials: 'MC' },
  { id: 'AGT-04', name: 'Rohan Kulkarni', roleTitle: 'Payments Specialist', specialty: 'Payment Issues', initials: 'RK' },
  { id: 'AGT-05', name: 'Sofia Alvarez', roleTitle: 'Refund Operations', specialty: 'Refund Status', initials: 'SA' },
  { id: 'AGT-06', name: 'Daniel Brooks', roleTitle: 'Orders & Cancellations', specialty: 'Cancellation', initials: 'DB' },
  { id: 'AGT-07', name: 'Ananya Verma', roleTitle: 'Returns Specialist', specialty: 'Return and Replacement', initials: 'AV' },
  { id: 'AGT-08', name: 'Liam O’Connor', roleTitle: 'Product Quality Lead', specialty: 'Product Issues', initials: 'LO' },
  { id: 'AGT-09', name: 'Kavya Iyer', roleTitle: 'Customer Advocate', specialty: 'Others', initials: 'KI' },
  { id: 'AGT-10', name: 'Noah Patel', roleTitle: 'Support Specialist', specialty: 'Delivery Issues', initials: 'NP' },
  { id: 'AGT-11', name: 'Elena Popov', roleTitle: 'Resolution Lead', specialty: 'Refund Status', initials: 'EP' },
] as const;

export function getAgentById(agentId: string | null): Agent | null {
  if (!agentId) return null;
  return SUPPORT_AGENTS.find((a) => a.id === agentId) ?? null;
}
