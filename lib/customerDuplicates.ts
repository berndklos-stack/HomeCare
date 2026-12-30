export type CustomerDuplicateCandidate = {
  id: string;
  name: string;
  company?: string | null;
  personalNumber?: string | null;
  archived?: boolean;
  revision?: number;
};

type Identity = {
  organizationNumber?: string;
  name?: string;
  company?: string;
  email?: string;
  phone?: string;
  phone2?: string;
  portalLoginEmail?: string;
  contacts?: Array<{ email?: string; phone?: string; phone2?: string; deletedAt?: string }>;
};

export function customerIdentityKey(value?: string) {
  return (value ?? "").trim().normalize("NFD").replace(/\p{M}/gu, "").toLowerCase().replace(/[^\p{L}\p{N}]/gu, "");
}

export function customerPhoneKey(value?: string) {
  const digits = (value ?? "").replace(/[^0-9]/g, "");
  return digits.length >= 7 ? digits.slice(-9) : "";
}

export function findCustomerDuplicates<T extends CustomerDuplicateCandidate & Identity>(input: Identity, customers: T[]) {
  const name = customerIdentityKey(input.name);
  const company = customerIdentityKey(input.company);
  const organizationNumber = customerIdentityKey(input.organizationNumber);
  const email = (input.email ?? "").trim().toLowerCase();
  const phones = [input.phone, input.phone2].map(customerPhoneKey).filter(Boolean);
  return customers.filter(customer => {
    if (name && name === customerIdentityKey(customer.name)) return true;
    if (company && company === customerIdentityKey(customer.company ?? undefined)) return true;
    if (organizationNumber && organizationNumber === customerIdentityKey(customer.organizationNumber)) return true;
    const contacts = [customer, ...(customer.contacts ?? []).filter(contact => !contact.deletedAt)];
    return (email && email === customer.portalLoginEmail?.trim().toLowerCase()) ||
      contacts.some(contact => (email && email === contact.email?.trim().toLowerCase()) ||
        [contact.phone, contact.phone2].map(customerPhoneKey).some(phone => phone && phones.includes(phone)));
  });
}

export function duplicateCandidatesFromRecord(record?: Record<string, unknown>): CustomerDuplicateCandidate[] {
  return Array.isArray(record?.duplicateCandidates) ? record.duplicateCandidates.filter((candidate): candidate is CustomerDuplicateCandidate =>
    Boolean(candidate && typeof candidate.id === "string" && typeof candidate.name === "string")) : [];
}
