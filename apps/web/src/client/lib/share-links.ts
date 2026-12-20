export type ShareLink = {
  id: string;
  url: string;
  createdAt: string;
  revokedAt: string | null;
};

export type ListedShareLink = Omit<ShareLink, "url"> & {
  /** Older rows have no sealed token, so the URL cannot be reconstructed. */
  url: string | null;
};

/** The active link the owner can show again, or null when none has a URL. */
export function reusableShareLink(links: ListedShareLink[]): ShareLink | null {
  for (const link of links) {
    if (link.revokedAt) continue;
    if (typeof link.url !== "string" || !link.url) continue;
    return {
      id: link.id,
      url: link.url,
      createdAt: link.createdAt,
      revokedAt: link.revokedAt,
    };
  }
  return null;
}
