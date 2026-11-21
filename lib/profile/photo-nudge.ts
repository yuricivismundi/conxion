// Photo is optional at signup. We ask for it at the moment it pays off:
// before sending a connection request (and hosting, via the trust gate).
// Set NEXT_PUBLIC_PHOTO_REQUIRED_TO_CONNECT=false to turn the connect check off.

export const PHOTO_REQUIRED_TO_CONNECT = process.env.NEXT_PUBLIC_PHOTO_REQUIRED_TO_CONNECT !== "false";
export const PHOTO_REQUIRED_CODE = "photo_required";
export const PHOTO_REQUIRED_MESSAGE =
  "Add a profile photo first. Dancers rarely accept requests from profiles without one.";
export const ADD_PHOTO_HREF = "/me/edit?need=photo";

/** Stock placeholder faces (old column default) are not a member's photo. */
export function isPlaceholderAvatarUrl(url: string | null | undefined) {
  return /pravatar\.cc/i.test(url ?? "");
}

export function hasProfilePhoto(profile: { avatar_path?: string | null; avatar_url?: string | null } | null | undefined) {
  if (!profile) return false;
  const url = (profile.avatar_url ?? "").trim();
  return Boolean((profile.avatar_path ?? "").trim() || (url && !isPlaceholderAvatarUrl(url)));
}
