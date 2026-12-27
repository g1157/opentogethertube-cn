//! 30-bit permission flags and role inheritance aligned 1:1 with `common/permissions.ts`
//! and `common/models/types.ts`.

use std::cmp::Ordering;
use std::collections::BTreeMap;

use bitflags::bitflags;
use serde::{Deserialize, Deserializer, Serialize, Serializer};

/// Wire-compatible room roles matching `common/models/types.ts` (`Owner = -1`, `0..=4`).
/// Ordering compares privilege rank (`UnregisteredUser < ... < Administrator < Owner`)
/// even though `Owner`'s wire discriminant is `-1`.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash)]
#[repr(i8)]
pub enum Role {
    Owner = -1,
    UnregisteredUser = 0,
    RegisteredUser = 1,
    TrustedUser = 2,
    Moderator = 3,
    Administrator = 4,
}

impl Role {
    pub const fn as_i8(self) -> i8 {
        self as i8
    }

    pub const fn from_i8(value: i8) -> Option<Self> {
        match value {
            -1 => Some(Self::Owner),
            0 => Some(Self::UnregisteredUser),
            1 => Some(Self::RegisteredUser),
            2 => Some(Self::TrustedUser),
            3 => Some(Self::Moderator),
            4 => Some(Self::Administrator),
            _ => None,
        }
    }

    /// Monotonic privilege rank so `Role::Owner` outranks `Role::Administrator`.
    pub const fn privilege_rank(self) -> u8 {
        match self {
            Self::UnregisteredUser => 0,
            Self::RegisteredUser => 1,
            Self::TrustedUser => 2,
            Self::Moderator => 3,
            Self::Administrator => 4,
            Self::Owner => 5,
        }
    }
}

impl Ord for Role {
    fn cmp(&self, other: &Self) -> Ordering {
        self.privilege_rank().cmp(&other.privilege_rank())
    }
}

impl PartialOrd for Role {
    fn partial_cmp(&self, other: &Self) -> Option<Ordering> {
        Some(self.cmp(other))
    }
}

impl Serialize for Role {
    fn serialize<S: Serializer>(&self, serializer: S) -> Result<S::Ok, S::Error> {
        serializer.serialize_i8(self.as_i8())
    }
}

impl<'de> Deserialize<'de> for Role {
    fn deserialize<D: Deserializer<'de>>(deserializer: D) -> Result<Self, D::Error> {
        let value = i8::deserialize(deserializer)?;
        Self::from_i8(value)
            .ok_or_else(|| serde::de::Error::custom(format!("invalid role {value}")))
    }
}

bitflags! {
    /// Permission bitmask aligned bit-for-bit with `PERMISSIONS` in `common/permissions.ts`.
    #[derive(Debug, Clone, Copy, PartialEq, Eq, Hash)]
    pub struct Permission: u32 {
        const PLAYBACK_PLAY_PAUSE                     = 1 << 0;
        const PLAYBACK_SKIP                           = 1 << 1;
        const PLAYBACK_SEEK                           = 1 << 2;
        const MANAGE_QUEUE_ADD                        = 1 << 3;
        const MANAGE_QUEUE_REMOVE                     = 1 << 4;
        const MANAGE_QUEUE_ORDER                      = 1 << 5;
        const MANAGE_QUEUE_VOTE                       = 1 << 6;
        const CHAT_SEND                               = 1 << 7;
        const CONFIGURE_ROOM_TITLE                    = 1 << 8;
        const CONFIGURE_ROOM_DESC                     = 1 << 9;
        const CONFIGURE_ROOM_VISIBILITY               = 1 << 10;
        const CONFIGURE_ROOM_QUEUE_MODE               = 1 << 11;
        const CONFIGURE_ROOM_PERMS_FOR_MODERATOR      = 1 << 12;
        const CONFIGURE_ROOM_PERMS_FOR_TRUSTED        = 1 << 13;
        const CONFIGURE_ROOM_PERMS_FOR_REGISTERED     = 1 << 14;
        const CONFIGURE_ROOM_PERMS_FOR_UNREGISTERED   = 1 << 15;
        const MANAGE_USERS_PROMOTE_ADMIN              = 1 << 16;
        const MANAGE_USERS_DEMOTE_ADMIN               = 1 << 17;
        const MANAGE_USERS_PROMOTE_MODERATOR          = 1 << 18;
        const MANAGE_USERS_DEMOTE_MODERATOR           = 1 << 19;
        const MANAGE_USERS_PROMOTE_TRUSTED            = 1 << 20;
        const MANAGE_USERS_DEMOTE_TRUSTED             = 1 << 21;
        const CONFIGURE_ROOM_OTHER                    = 1 << 22;
        const PLAYBACK_SPEED                          = 1 << 23;
        const MANAGE_USERS_KICK                       = 1 << 24;
        const MANAGE_QUEUE_PLAY_NOW                   = 1 << 25;
        const MANAGE_QUEUE_EDIT                       = 1 << 26;
        const CONFIGURE_ROOM_SET_NOTES                = 1 << 27;
        const CONFIGURE_ROOM_SET_DANMAKU_SOURCE       = 1 << 28;
        const MANAGE_USERS_MUTE                       = 1 << 29;
    }
}

/// Minimum role required for a single permission bit (mirrors `PERMISSIONS[].minRole` in `common/permissions.ts`).
pub fn min_role_for(perm: Permission) -> Role {
    if perm.intersects(
        Permission::CONFIGURE_ROOM_PERMS_FOR_MODERATOR
            | Permission::MANAGE_USERS_PROMOTE_ADMIN
            | Permission::MANAGE_USERS_DEMOTE_ADMIN,
    ) {
        Role::Administrator
    } else if perm.intersects(
        Permission::CONFIGURE_ROOM_PERMS_FOR_TRUSTED
            | Permission::MANAGE_USERS_PROMOTE_MODERATOR
            | Permission::MANAGE_USERS_DEMOTE_MODERATOR,
    ) {
        Role::Moderator
    } else if perm.intersects(
        Permission::CONFIGURE_ROOM_PERMS_FOR_REGISTERED
            | Permission::MANAGE_USERS_PROMOTE_TRUSTED
            | Permission::MANAGE_USERS_DEMOTE_TRUSTED
            | Permission::MANAGE_USERS_KICK
            | Permission::MANAGE_USERS_MUTE,
    ) {
        Role::TrustedUser
    } else if perm.intersects(
        Permission::MANAGE_QUEUE_REMOVE
            | Permission::CONFIGURE_ROOM_TITLE
            | Permission::CONFIGURE_ROOM_DESC
            | Permission::CONFIGURE_ROOM_VISIBILITY
            | Permission::CONFIGURE_ROOM_QUEUE_MODE
            | Permission::CONFIGURE_ROOM_PERMS_FOR_UNREGISTERED
            | Permission::CONFIGURE_ROOM_OTHER,
    ) {
        Role::RegisteredUser
    } else {
        Role::UnregisteredUser
    }
}

/// Role-to-permission grant map that always enforces full grants for `Owner` & `Administrator`
/// and automatically strips permissions below `min_role_for` on update.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct Grants {
    masks: BTreeMap<Role, u32>,
}

impl Default for Grants {
    fn default() -> Self {
        let mut masks = BTreeMap::new();
        let unregistered = (Permission::PLAYBACK_PLAY_PAUSE
            | Permission::PLAYBACK_SKIP
            | Permission::PLAYBACK_SEEK
            | Permission::PLAYBACK_SPEED
            | Permission::MANAGE_QUEUE_ADD
            | Permission::MANAGE_QUEUE_ORDER
            | Permission::MANAGE_QUEUE_VOTE
            | Permission::MANAGE_QUEUE_PLAY_NOW
            | Permission::MANAGE_QUEUE_EDIT
            | Permission::CHAT_SEND
            | Permission::CONFIGURE_ROOM_SET_NOTES
            | Permission::CONFIGURE_ROOM_SET_DANMAKU_SOURCE)
            .bits();
        masks.insert(Role::UnregisteredUser, unregistered);
        masks.insert(
            Role::RegisteredUser,
            (Permission::MANAGE_QUEUE_REMOVE
                | Permission::CONFIGURE_ROOM_TITLE
                | Permission::CONFIGURE_ROOM_DESC
                | Permission::CONFIGURE_ROOM_VISIBILITY
                | Permission::CONFIGURE_ROOM_QUEUE_MODE
                | Permission::CONFIGURE_ROOM_OTHER)
                .bits(),
        );
        masks.insert(Role::TrustedUser, 0);
        masks.insert(
            Role::Moderator,
            (Permission::MANAGE_USERS_PROMOTE_TRUSTED
                | Permission::MANAGE_USERS_DEMOTE_TRUSTED
                | Permission::MANAGE_USERS_KICK
                | Permission::MANAGE_USERS_MUTE)
                .bits(),
        );
        masks.insert(Role::Administrator, Permission::all().bits());
        masks.insert(Role::Owner, Permission::all().bits());
        Self { masks }
    }
}

impl Grants {
    pub fn set_role_grants(&mut self, role: Role, mask: Permission) {
        if matches!(role, Role::Owner | Role::Administrator) {
            self.masks.insert(role, Permission::all().bits());
            return;
        }
        let mut sanitized = Permission::empty();
        for bit in mask.iter() {
            if role >= min_role_for(bit) {
                sanitized.insert(bit);
            }
        }
        self.masks.insert(role, sanitized.bits());
    }

    pub fn role_has(&self, role: Role, required: Permission) -> bool {
        if matches!(role, Role::Owner | Role::Administrator) {
            return true;
        }
        let effective = self
            .masks
            .iter()
            .filter(|(&r, _)| r <= role)
            .fold(0u32, |acc, (_, &bits)| acc | bits);
        let perm = Permission::from_bits_truncate(effective);
        perm.contains(required)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn enforces_owner_admin_full_access_and_strips_disallowed_guest_bits() {
        let mut grants = Grants::default();
        assert_eq!(Role::Owner.as_i8(), -1);
        assert!(Role::Owner > Role::Administrator);
        assert_eq!(serde_json::to_string(&Role::Owner).unwrap(), "-1");
        assert_eq!(serde_json::from_str::<Role>("-1").unwrap(), Role::Owner);

        assert!(grants.role_has(Role::Owner, Permission::all()));
        assert!(grants.role_has(
            Role::Administrator,
            Permission::CONFIGURE_ROOM_PERMS_FOR_MODERATOR
        ));

        // Verify bit parity with `common/permissions.ts`
        assert_eq!(Permission::MANAGE_QUEUE_ADD.bits(), 1 << 3);
        assert_eq!(Permission::CHAT_SEND.bits(), 1 << 7);
        assert_eq!(Permission::CONFIGURE_ROOM_TITLE.bits(), 1 << 8);
        assert_eq!(Permission::PLAYBACK_SPEED.bits(), 1 << 23);
        assert_eq!(Permission::MANAGE_USERS_MUTE.bits(), 1 << 29);

        grants.set_role_grants(
            Role::UnregisteredUser,
            Permission::CHAT_SEND | Permission::MANAGE_QUEUE_REMOVE | Permission::MANAGE_USERS_KICK,
        );
        assert!(grants.role_has(Role::UnregisteredUser, Permission::CHAT_SEND));
        assert!(!grants.role_has(Role::UnregisteredUser, Permission::MANAGE_QUEUE_REMOVE));
        assert!(!grants.role_has(Role::UnregisteredUser, Permission::MANAGE_USERS_KICK));

        grants.set_role_grants(Role::Owner, Permission::empty());
        assert!(grants.role_has(Role::Owner, Permission::all()));
    }
}
