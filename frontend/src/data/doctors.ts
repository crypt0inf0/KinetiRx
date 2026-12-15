const LOCAL_STORAGE_KEY = 'kinetirx_doctor_list_v1';

export function loadLegacyDoctorNames(): string[] {
  try {
    const saved = localStorage.getItem(LOCAL_STORAGE_KEY);
    if (saved) {
      const parsed = JSON.parse(saved);
      if (Array.isArray(parsed)) {
        return [...new Set(parsed.filter((name): name is string => typeof name === 'string').map(name => name.trim()).filter(Boolean))];
      }
    }
  } catch (err) {
    console.error('Failed to read legacy doctor names from localStorage:', err);
  }
  return [];
}

export function clearLegacyDoctorNames(): void {
  try {
    localStorage.removeItem(LOCAL_STORAGE_KEY);
  } catch (err) {
    console.error('Failed to clear migrated doctor names from localStorage:', err);
  }
}
