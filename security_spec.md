# Firestore Security Specification (`security_spec.md`)

## 1. Data Invariants
1. **Owner-Only Account Isolation**: `/users/{userId}` holds user email PII and may only be read, created, or updated by `request.auth.uid == userId`. Collection listing on `/users` is strictly forbidden.
2. **Parent-Bound Career Saves**: `/users/{userId}/saveData/{saveId}` must belong to an existing parent `/users/{userId}` document (`exists(...)`), enforce `saveId == 'career'`, and keep `uid == request.auth.uid` immutable.
3. **PII-Free Multiplayer Profiles**: `/driverProfiles/{userId}` never stores `email` or credentials. Any signed-in user may look up bounded profiles (`limit <= 10` when listing where `isPublicProfile == true`), while writes are strictly limited to the owning UID.
4. **Immutable Ownership & Temporal Integrity**: `uid` and `createdAt` cannot change after creation; `createdAt` and `updatedAt` must equal `request.time`.
5. **Bounded Sizes & Arrays**: All strings have strict max lengths, `driverNumber` is bounded `1..99`, `driverStandings` (`<= 10`), `constructorStandings` (`<= 5`), and `raceHistory` (`<= 24`) have strict array size limits, and optional `achievements` (`<= 32` keys) and `teamAdminConfig` (`<= 16` keys with strict sub-map bounds) are key-allowlisted.

## 2. Adversarial "Dirty Dozen" Payloads (Expected: PERMISSION_DENIED)
1. **Unauthenticated Read on `/users/u1`**: `request.auth == null` -> Denied.
2. **Cross-User PII Read on `/users/u2` by `u1`**: `request.auth.uid != userId` -> Denied.
3. **Collection Scrape (`list` on `/users`)**: Listing user accounts -> Denied (`allow list: if false`).
4. **Identity Spoofing on `/users/u1` Create**: `{ uid: "u2", email: "a@b.com", ... }` -> Denied (`data.uid == request.auth.uid` fails).
5. **Shadow / Ghost Field Injection on `/users/u1`**: Adding `{ isAdmin: true }` -> Denied (`hasOnly(...)` rejects).
6. **Client-Forged Timestamp on `/users/u1`**: `{ updatedAt: Timestamp(2020-01-01) }` -> Denied (`updatedAt == request.time` fails).
7. **Orphaned Career Save**: Writing `/users/u1/saveData/career` without parent `/users/u1` -> Denied (`exists(/users/u1)` fails).
8. **Arbitrary Save Doc ID Poisoning**: Writing `/users/u1/saveData/hacked_1500_chars` -> Denied (`saveId == 'career'` and `isValidId` fail).
9. **Unbounded Array Bomb on CareerSave**: `raceHistory` with 500 items -> Denied (`size() <= 24` fails).
10. **PII Leak Attempt on `/driverProfiles/u1`**: Injecting `email: "leak@test.com"` -> Denied (`hasOnly(...)` rejects).
11. **Unbounded List Query on `/driverProfiles`**: Listing with `limit(1000)` -> Denied (`request.query.limit <= 10` fails).
12. **Immutability Breach on `uid` Update**: Changing `uid` on `/driverProfiles/u1` update -> Denied (`incoming().uid == existing().uid` fails).
