// Photo is optional at signup. We ask for it at the moment it pays off:
// before sending a connection request (and hosting, via the trust gate).
// Set NEXT_PUBLIC_PHOTO_REQUIRED_TO_CONNECT=false to turn the connect check off.

export const PHOTO_REQUIRED_TO_CONNECT = process.env.NEXT_PUBLIC_PHOTO_REQUIRED_TO_CONNECT !== "false";
export const PHOTO_REQUIRED_CODE = "photo_required";
export const PHOTO_REQUIRED_MESSAGE =
  "Add a profile photo first. Dancers rarely accept requests from profiles without one.";
export const ADD_PHOTO_HREF = "/me/edit?need=photo";

export function hasProfilePhoto(profile: { avatar_path?: string | null; avatar_url?: string | null } | null | undefined) {
  if (!profile) return false;
  return Boolean((profile.avatar_path ?? "").trim() || (profile.avatar_url ?? "").trim());
}
