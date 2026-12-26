//! RFC 6890 / private / loopback / special-purpose IPv4 and IPv6 classification.

use std::net::{IpAddr, Ipv4Addr, Ipv6Addr};

/// Returns `true` if the IPv4 address belongs to a non-public, loopback, link-local,
/// private, CGNAT, documentation, benchmark, multicast, or reserved range.
pub fn is_private_ipv4(ip: Ipv4Addr) -> bool {
    let [a, b, c, _] = ip.octets();
    a == 0
        || a == 10
        || a == 127
        || (a == 100 && (64..=127).contains(&b))
        || (a == 169 && b == 254)
        || (a == 172 && (16..=31).contains(&b))
        || (a == 192 && b == 0 && (c == 0 || c == 2))
        || (a == 192 && b == 88 && c == 99)
        || (a == 192 && b == 168)
        || (a == 198 && (b == 18 || b == 19))
        || (a == 198 && b == 51 && c == 100)
        || (a == 203 && b == 0 && c == 113)
        || a >= 224
}

/// Returns `true` if the IPv6 address is non-public, including IPv4-mapped, NAT64,
/// deprecated IPv4-compatible, Teredo, 6to4, ULA, link-local, site-local, and multicast.
pub fn is_private_ipv6(ip: Ipv6Addr) -> bool {
    let bits = u128::from(ip);
    if bits == 0 || bits == 1 {
        return true; // :: and ::1
    }
    let top96 = bits >> 32;
    if top96 == 0 {
        return true; // ::/96 deprecated IPv4-compatible
    }
    if top96 == 0xffff {
        return is_private_ipv4(Ipv4Addr::from((bits & 0xffff_ffff) as u32));
    }
    if top96 == 0x0064_ff9b_0000_0000_0000_0000 {
        return is_private_ipv4(Ipv4Addr::from((bits & 0xffff_ffff) as u32)); // 64:ff9b::/96 NAT64
    }
    let top48 = bits >> 80;
    if top48 == 0x0064_ff9b_0001 {
        return true; // 64:ff9b:1::/48 local-use NAT64
    }
    let top64 = bits >> 64;
    if top64 == 0x0100_0000_0000_0000 {
        return true; // 100::/64 discard-only
    }
    let top32 = bits >> 96;
    if top32 == 0x2001_0000 || top32 == 0x2001_0db8 {
        return true; // 2001::/32 Teredo, 2001:db8::/32 documentation
    }
    let top16 = (bits >> 112) as u16;
    top16 == 0x2002 // 6to4
        || (top16 & 0xfe00) == 0xfc00 // fc00::/7 ULA
        || (top16 & 0xffc0) == 0xfe80 // fe80::/10 link-local
        || (top16 & 0xffc0) == 0xfec0 // fec0::/10 deprecated site-local
        || (top16 & 0xff00) == 0xff00 // ff00::/8 multicast
}

/// Returns `true` if an `IpAddr` must be rejected for public outbound requests.
pub fn is_private_ip(ip: IpAddr) -> bool {
    match ip {
        IpAddr::V4(v4) => is_private_ipv4(v4),
        IpAddr::V6(v6) => is_private_ipv6(v6),
    }
}

/// Parses an address string (stripping optional IPv6 brackets and zone suffix) and fails closed
/// on malformed values.
pub fn is_private_address(address: &str) -> bool {
    let trimmed = address
        .trim()
        .strip_prefix('[')
        .and_then(|s| s.strip_suffix(']'))
        .unwrap_or(address.trim());
    let bare = trimmed.split('%').next().unwrap_or("");
    match bare.parse::<IpAddr>() {
        Ok(ip) => is_private_ip(ip),
        Err(_) => true,
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn rejects_all_private_and_special_addresses() {
        let blocked = [
            "127.0.0.1",
            "10.0.0.1",
            "100.64.0.1",
            "169.254.169.254",
            "172.16.0.1",
            "172.31.255.255",
            "192.0.0.1",
            "192.0.2.1",
            "192.88.99.1",
            "192.168.1.1",
            "198.18.0.1",
            "198.51.100.1",
            "203.0.113.1",
            "224.0.0.1",
            "0.0.0.0",
            "::",
            "::1",
            "0:0:0:0:0:0:0:1",
            "::7f00:1",
            "::ffff:127.0.0.1",
            "::ffff:7f00:1",
            "64:ff9b::127.0.0.1",
            "64:ff9b:1::1",
            "100::1",
            "2001::1",
            "2001:db8::1",
            "2002:7f00:1::1",
            "fc00::1",
            "fd00::1",
            "fe80::1",
            "fe80::1%en0",
            "fec0::1",
            "ff02::1",
            "[::1]",
            "not-an-ip",
            "",
        ];
        for ip in blocked {
            assert!(is_private_address(ip), "expected {ip} to be rejected");
        }
    }

    #[test]
    fn accepts_public_ipv4_and_ipv6() {
        let allowed = [
            "8.8.8.8",
            "1.1.1.1",
            "93.184.216.34",
            "172.32.0.1",
            "2001:4860:4860::8888",
            "2606:4700:4700::1111",
            "::ffff:8.8.8.8",
            "[2001:4860:4860::8888]",
        ];
        for ip in allowed {
            assert!(!is_private_address(ip), "expected {ip} to be accepted");
        }
    }
}
