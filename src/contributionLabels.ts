export const getGroupedCategoryKey = (category: string | null | undefined): string => {
  const normalized = (category || '').toString().trim().toLowerCase();

  if (
    normalized === 'kofi' ||
    normalized === 'ama' ||
    normalized === 'kofi&ama' ||
    normalized === 'kofi & ama' ||
    normalized === 'kofi-ama' ||
    normalized === 'kofi_ama'
  ) {
    return 'kofi-ama';
  }

  return normalized;
};

export const formatCategoryLabel = (category: string): string => {
  if (!category) {
    return 'No Category';
  }

  if (category === 'kofi-ama') {
    return 'Kofi & Ama';
  }

  if (category.trim().toLowerCase() === 'harvest') {
    return 'Main Harvest';
  }

  return category
    .replace(/[_-]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .replace(/\b\w/g, (char) => char.toUpperCase());
};
