import { expect, test } from "@playwright/test";
import { findCustomerDuplicates, customerPhoneKey } from "../lib/customerDuplicates";
import { prepareCustomerMutations, overlayPendingCustomerMutations } from "../lib/customerSync";
import { createSyncMutation, nextPendingMutation, approveCustomerDuplicate } from "../lib/syncQueue";

const customer = { id: "CUS-a", name: "Melanie", contact: "Melanie", email: "melanie@example.test", phone: "+46 70 123 45 67", organizationNumber: "556123-4567", personalNumber: "011" };
test("Dublettenprüfung erkennt Namen, E-Mail und internationale Telefonnummern", () => {
  expect(customerPhoneKey("0701234567")).toBe(customerPhoneKey(customer.phone));
  expect(findCustomerDuplicates({ name: "melanie" }, [customer])).toHaveLength(1);
  expect(findCustomerDuplicates({ email: " MELANIE@EXAMPLE.TEST " }, [customer])).toHaveLength(1);
  expect(findCustomerDuplicates({ phone: "0046701234567" }, [customer])).toHaveLength(1);
  expect(findCustomerDuplicates({ organizationNumber: "5561234567" }, [customer])).toHaveLength(1);
  expect(findCustomerDuplicates({ name: "Andere", phone: "0123" }, [customer])).toHaveLength(0);
});
test("Kundenanlage übermittelt keine lokal berechnete Nummer; Bestätigung bleibt im Create-Payload", () => {
  const planned = prepareCustomerMutations([], [customer], undefined, { [customer.id]: ["CUS-existing"] });
  const create = planned.mutations.find(m => m.entityType === "customer")!;
  expect(create.payload).not.toHaveProperty("personalNumber");
  expect(create.payload).toMatchObject({ identityEmail: customer.email, identityPhone: customer.phone, duplicateAcknowledgedIds: ["CUS-existing"] });
  const stale = createSyncMutation({ ...create, payload: { personalNumber: "012" } });
  expect(overlayPendingCustomerMutations([customer], [stale])[0].personalNumber).toBe("011");
});
test("Dubletten-Konflikt hält abhängige Mutationen zurück und Freigabe erzeugt frische Mutations-ID", () => {
  const plan = prepareCustomerMutations([], [customer]);
  const queue = plan.mutations.map(m => createSyncMutation(m));
  queue[0] = { ...queue[0], status: "conflict", error: "CUSTOMER_DUPLICATE_REVIEW" };
  expect(nextPendingMutation(queue)).toBeUndefined();
  const next = approveCustomerDuplicate(queue, queue[0].id, ["existing"]);
  expect(next[0].id).not.toBe(queue[0].id);
  expect(next[0].entityId).toBe(queue[0].entityId);
  expect(next[0].payload.duplicateAcknowledgedIds).toEqual(["existing"]);
  expect(next[0].status).toBe("pending");
  expect(nextPendingMutation(next)?.entityType).toBe("customer");
});
