import type { User, UserProfile } from '@prisma/client';
import type { AccentColor, PublicUser, ThemeMode } from '@titanapt/shared';

export function serializeUser(user: User & { profile: UserProfile | null }): PublicUser {
  const profile = user.profile;
  // Uploads persist the bytes in avatarData and clear avatarPath (the P6
  // Workers/DB-storage migration), so gating on avatarPath alone made
  // avatarUrl permanently null and the uploaded photo never displayed.
  const hasAvatar = Boolean(profile?.avatarPath || profile?.avatarData?.byteLength);
  return {
    id: user.id,
    email: user.emailOriginal,
    displayName: profile?.displayName ?? 'Learner',
    role: user.role,
    timezone: profile?.timezone ?? 'Asia/Kolkata',
    theme: (profile?.theme ?? 'dark') as ThemeMode,
    accent: (profile?.accent ?? 'orange') as AccentColor,
    // The version suffix changes whenever the profile row is updated, so the
    // topbar/sidebar <img> (whose src is otherwise stable) refetches right
    // after a replacement instead of showing the previous photo.
    avatarUrl: hasAvatar && profile ? `/api/auth/avatar?v=${user.id}-${profile.updatedAt.getTime()}` : null,
    createdAt: user.createdAt.toISOString(),
  };
}

export function serializeCompany(company: {
  id: string;
  slug: string;
  name: string;
  initials: string;
  overview: string;
  headquarters: string | null;
  website: string | null;
  founded: string | null;
  parent: string | null;
  mainBusiness: string | null;
  industries: string | null;
  technology: string | null;
  platforms: string | null;
  careersUrl: string | null;
  logoSource: string | null;
  logoStatus: string;
  sourceNote: string;
  verifiedAt: Date;
  topicSlugs: string[];
}) {
  return {
    ...company,
    verifiedAt: company.verifiedAt.toISOString().slice(0, 10),
  };
}
