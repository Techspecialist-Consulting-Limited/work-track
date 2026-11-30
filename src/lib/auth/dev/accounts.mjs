// Placeholder identities for development and testing. Real Microsoft sign-in can
// never produce this tenant value. Shared with the synthetic data seed.
export const DEV_PROVIDER_ID = "worktrack-dev-mock";
export const DEV_TENANT_ID = "dev-tenant";

export const DEV_ACCOUNTS = Object.freeze({
  staff: Object.freeze({
    oid: "dev-staff",
    employeeCode: "syn-staff",
    name: "Test Staff",
    email: "staff@worktrack.test",
    label: "Staff",
  }),
  // One executive account stands for HR and the Chairman. It is also the
  // configuration administrator, so administration can be tested.
  executive: Object.freeze({
    oid: "dev-executive",
    employeeCode: "syn-executive",
    name: "Test Executive",
    email: "executive@worktrack.test",
    label: "Executive",
  }),
});
