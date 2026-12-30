import { mediaUrl } from "../utils/media";

/**
 * Content for a group's avatar circle: the group photo when there is one,
 * otherwise the group's emoji (the circle keeps the group's colour).
 */
function GroupAvatarFill({ group }) {
  if (group?.photo) {
    return (
      <img
        className="avatar-img"
        src={mediaUrl(group.photo)}
        alt=""
        draggable={false}
      />
    );
  }

  return group?.emoji || "👥";
}

export default GroupAvatarFill;
