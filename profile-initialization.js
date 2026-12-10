export function isExpectedOwnerAccessDenial(error) {
  return error?.code === "42501" && error?.message === "Good Work owner access required";
}

export function resolveOwnerProfiles(result) {
  if (result?.error && !isExpectedOwnerAccessDenial(result.error)) {
    return { ok: false, owner: false, profiles: [] };
  }
  const profiles = Array.isArray(result?.data) ? result.data : [];
  return { ok: true, owner: profiles.length > 0, profiles };
}

export function mayCreateSelfServiceProfile(owner, memberResult) {
  return !owner && !memberResult?.error && Array.isArray(memberResult?.data) && memberResult.data.length === 0;
}
