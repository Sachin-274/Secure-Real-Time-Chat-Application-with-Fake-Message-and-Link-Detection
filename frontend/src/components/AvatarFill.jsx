import { mediaUrl } from "../utils/media";

/**
 * Drop-in content for any avatar circle:
 * the profile photo when there is one, otherwise the first letter.
 */
function AvatarFill({ user }) {
  if (user?.profileImage) {
    return (
      <img
        className="avatar-img"
        src={mediaUrl(user.profileImage)}
        alt=""
        draggable={false}
      />
    );
  }

  return (user?.name || "?").charAt(0).toUpperCase();
}

export default AvatarFill;
