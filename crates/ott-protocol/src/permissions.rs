//! 30-bit permission flags and role inheritance matching `common/permissions.ts`.

use std::collections::BTreeMap;

use bitflags::bitflags;
use serde::{Deserialize, Serialize};

#[derive(Debug, Clone, Copy, PartialEq, Eq, PartialOrd, Ord, Hash, Serialize, Deserialize)]
#[repr(i8)]
pub enum Role {
    UnregisteredUser = 0,
    RegisteredUser = 1,
    TrustedUser = 2,
    Moderator = 3,
    Administrator = 4,
    Owner = 5,
}

bitflags! {
    /// Permission bitmask aligned with `common/permissions.ts`.
    #[derive(Debug, Clone, Copy, PartialEq, Eq, Hash)]
    pub struct Permission: u32 {
        const PLAYBACK_PLAY_PAUSE        = 1 << 0;
        const PLAYBACK_SKIP              = 1 << 1;
        const PLAYBACK_SEEK              = 1 << 2;
        const PLAYBACK_SPEED             = 1 << 3;
        const MANAGE_QUEUE_ADD           = 1 << 4;
        const MANAGE_QUEUE_REMOVE        = 1 << 5;
        const MANAGE_QUEUE_ORDER         = 1 << 6;
        const MANAGE_QUEUE_VOTE          = 1 << 7;
        const MANAGE_QUEUE_PROMOTE       = 1 << 8;
        const MANAGE_QUEUE_SHUFFLE       = 1 << 9;
        const MANAGE_QUEUE_RESTORE       = 1 << 10;
        const MANAGE_QUEUE_UPDATE        = 1 << 11;
        const CHAT_SEND                  = 1 << 12;
        const CHAT_MUTE                  = 1 << 13;
        const CONFIGURE_ROOM_TITLE       = 1 << 14;
        const CONFIGURE_ROOM_DESC        = 1 << 15;
        const CONFIGURE_ROOM_VISIBILITY  = 1 << 16;
        const CONFIGURE_ROOM_QUEUE_MODE  = 1 << 17;
        const CONFIGURE_ROOM_PERMISSIONS = 1 << 18;
        const CONFIGURE_ROOM_AUTO_SKIP   = 1 << 19;
        const CONFIGURE_ROOM_RESTORE_BEHAVIOR = 1 << 20;
        const CONFIGURE_ROOM_VOTE_SKIP   = 1 << 21;
        const CONFIGURE_ROOM_BUFFER_GATE = 1 << 22;
        const CONFIGURE_ROOM_DANMAKU     = 1 << 23;
        const MANAGE_USERS_KICK          = 1 << 24;
        const MANAGE_USERS_ROLES         = 1 << 25;
        const NOTES_ADD                  = 1 << 26;
        const NOTES_DELETE               = 1 << 27;
        const VOICE_JOIN                 = 1 << 28;
        const UNDO_ACTIONS               = 1 << 29;
    }
}

/// Minimum role required for sensitive permissions (mirrors `common/permissions.ts` `minRole`).
pub fn min_role_for(perm: Permission) -> Role {
    if perm.intersects(
        Permission::CONFIGURE_ROOM_PERMISSIONS
            | Permission::MANAGE_USERS_ROLES
            | Permission::MANAGE_USERS_KICK
            | Permission::CHAT_MUTE,
    ) {
        Role::Moderator
    } else if perm.intersects(
        Permission::MANAGE_QUEUE_REMOVE
            | Permission::CONFIGURE_ROOM_TITLE
            | Permission::CONFIGURE_ROOM_DESC
            | Permission::CONFIGURE_ROOM_VISIBILITY
            | Permission::CONFIGURE_ROOM_QUEUE_MODE
            | Permission::CONFIGURE_ROOM_AUTO_SKIP,
    ) {
        Role::RegisteredUser
    } else {
        Role::UnregisteredUser
    }
}

/// Role-to-permission grant map that always enforces full grants for `Owner` & `Administrator`
/// and automatically strips permissions below `min_role_for` on load.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct Grants {
    masks: BTreeMap<Role, u32>,
}

impl Default for Grants {
    fn default() -> Self {
        let mut masks = BTreeMap::new();
        let basic = (Permission::PLAYBACK_PLAY_PAUSE
            | Permission::PLAYBACK_SEEK
            | Permission::PLAYBACK_SKIP
            | Permission::MANAGE_QUEUE_ADD
            | Permission::MANAGE_QUEUE_VOTE
            | Permission::CHAT_SEND
            | Permission::VOICE_JOIN)
            .bits();
        masks.insert(Role::UnregisteredUser, basic);
        masks.insert(
            Role::RegisteredUser,
            basic
                | (Permission::MANAGE_QUEUE_REMOVE
                    | Permission::MANAGE_QUEUE_ORDER
                    | Permission::NOTES_ADD
                    | Permission::CONFIGURE_ROOM_TITLE
                    | Permission::CONFIGURE_ROOM_DESC
                    | Permission::CONFIGURE_ROOM_VISIBILITY
                    | Permission::CONFIGURE_ROOM_QUEUE_MODE
                    | Permission::CONFIGURE_ROOM_AUTO_SKIP)
                    .bits(),
        );
        masks.insert(
            Role::TrustedUser,
            masks[&Role::RegisteredUser]
                | (Permission::MANAGE_QUEUE_PROMOTE
                    | Permission::MANAGE_QUEUE_SHUFFLE
                    | Permission::PLAYBACK_SPEED
                    | Permission::UNDO_ACTIONS)
                    .bits(),
        );
        masks.insert(
            Role::Moderator,
            Permission::all()
                .difference(Permission::CONFIGURE_ROOM_PERMISSIONS)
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
        assert!(grants.role_has(Role::Owner, Permission::all()));
        assert!(grants.role_has(Role::Administrator, Permission::CONFIGURE_ROOM_PERMISSIONS));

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
