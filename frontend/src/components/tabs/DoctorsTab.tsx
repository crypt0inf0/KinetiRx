import React, { useMemo, useState } from 'react';
import { MapPin, Pencil, Phone, Plus, Search, Stethoscope, Trash2, UserRound, X } from 'lucide-react';
import { DoctorProfile } from '../../types';
import { SearchClearButton } from '../SearchClearButton';

interface DoctorsTabProps {
  doctors: DoctorProfile[];
  setDoctors: React.Dispatch<React.SetStateAction<DoctorProfile[]>>;
  canManageDoctors: boolean;
}

const emptyDoctor = (): DoctorProfile => ({
  id: '',
  name: '',
  qualification: '',
  specialty: '',
  phone: '',
  clinic: '',
  address: '',
});

export const DoctorsTab: React.FC<DoctorsTabProps> = ({ doctors, setDoctors, canManageDoctors }) => {
  const [search, setSearch] = useState('');
  const [isFormOpen, setIsFormOpen] = useState(false);
  const [editing, setEditing] = useState<DoctorProfile | null>(null);
  const [form, setForm] = useState<DoctorProfile>(emptyDoctor);
  const [error, setError] = useState('');

  const openNewForm = () => {
    setEditing(null);
    setForm(emptyDoctor());
    setError('');
    setIsFormOpen(true);
  };

  const openEditForm = (doctor: DoctorProfile) => {
    setEditing(doctor);
    setForm({ ...doctor });
    setError('');
    setIsFormOpen(true);
  };

  const closeForm = () => {
    setEditing(null);
    setForm(emptyDoctor());
    setError('');
    setIsFormOpen(false);
  };

  const handleSubmit = (event: React.FormEvent) => {
    event.preventDefault();
    const name = form.name.trim();
    if (!name) {
      setError('Doctor name is required.');
      return;
    }
    if (doctors.some(doctor => doctor.id !== editing?.id && doctor.name.trim().toLowerCase() === name.toLowerCase())) {
      setError('A doctor profile with this name already exists.');
      return;
    }

    const saved: DoctorProfile = {
      ...form,
      id: editing?.id || crypto.randomUUID(),
      name,
      qualification: form.qualification.trim(),
      specialty: form.specialty.trim(),
      phone: form.phone.trim(),
      clinic: form.clinic.trim(),
      address: form.address.trim(),
    };
    setDoctors(previous =>
      editing
        ? previous.map(doctor => (doctor.id === editing.id ? saved : doctor))
        : [saved, ...previous]
    );
    closeForm();
  };

  const handleDelete = (doctor: DoctorProfile) => {
    if (!confirm(`Delete the profile for ${doctor.name}?`)) return;
    setDoctors(previous => previous.filter(item => item.id !== doctor.id));
  };

  const doctorSearchIndex = useMemo(
    () =>
      doctors.map(doctor => ({
        doctor,
        searchText: [
          doctor.name,
          doctor.qualification,
          doctor.specialty,
          doctor.phone,
          doctor.clinic,
          doctor.address,
        ]
          .join(' ')
          .toLowerCase(),
      })),
    [doctors]
  );
  const filtered = useMemo(() => {
    const query = search.toLowerCase();
    return doctorSearchIndex
      .filter(({ searchText }) => searchText.includes(query))
      .map(({ doctor }) => doctor);
  }, [doctorSearchIndex, search]);

  const updateField = (field: keyof DoctorProfile, value: string) => {
    setForm(previous => ({ ...previous, [field]: value }));
  };

  const textInputClass =
    'w-full p-2.5 bg-surface border border-border rounded-xl text-text placeholder:text-text-muted outline-none focus:border-primary';

  return (
    <div className="space-y-5">
      <div className="p-6 rounded-3xl glass-panel flex justify-between items-center flex-wrap gap-4 text-text">
        <div>
          <h2 className="text-xl sm:text-2xl font-bold flex items-center gap-2.5">
            <span className="w-9 h-9 rounded-xl bg-primary/15 border border-primary/30 flex items-center justify-center text-primary">
              <Stethoscope className="w-5 h-5" />
            </span>
            Doctor Profiles
            <span className="bg-primary/15 border border-primary/30 text-primary text-xs font-mono px-3 py-0.5 rounded-full">
              {doctors.length}
            </span>
          </h2>
          <p className="text-xs text-text-muted mt-1">
            Shared doctor directory used by POS, patient profiles, and OPD visits.
          </p>
        </div>
        {!isFormOpen && canManageDoctors && (
          <button type="button" onClick={openNewForm} className="btn-primary px-4 py-2 rounded-xl text-xs">
            <Plus className="w-4 h-4" />
            Add Doctor Profile
          </button>
        )}
      </div>

      {!canManageDoctors && (
        <p className="text-xs text-text-muted">View-only directory. Contact an administrator to manage doctor profiles.</p>
      )}

      {isFormOpen && (
        <form onSubmit={handleSubmit} className="p-5 rounded-3xl glass-panel space-y-3">
          <div className="flex items-center justify-between">
            <h3 className="font-bold text-text">{editing ? 'Edit Doctor Profile' : 'New Doctor Profile'}</h3>
            <button type="button" onClick={closeForm} aria-label="Close form" className="p-1 text-text-muted hover:text-text">
              <X className="w-4 h-4" />
            </button>
          </div>
          {error && <p role="alert" className="text-xs text-rose-600 dark:text-rose-400">{error}</p>}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <label className="text-xs text-text-muted">
              Doctor name *
              <input autoFocus value={form.name} onChange={event => updateField('name', event.target.value)} className={`${textInputClass} mt-1`} required />
            </label>
            <label className="text-xs text-text-muted">
              Qualifications / Degree
              <input value={form.qualification} onChange={event => updateField('qualification', event.target.value)} className={`${textInputClass} mt-1`} placeholder="e.g. MBBS, MD" />
            </label>
            <label className="text-xs text-text-muted">
              Specialty
              <input value={form.specialty} onChange={event => updateField('specialty', event.target.value)} className={`${textInputClass} mt-1`} placeholder="e.g. Cardiology" />
            </label>
            <label className="text-xs text-text-muted">
              Mobile number
              <input value={form.phone} onChange={event => updateField('phone', event.target.value)} className={`${textInputClass} mt-1`} type="tel" />
            </label>
            <label className="text-xs text-text-muted">
              Clinic / Hospital
              <input value={form.clinic} onChange={event => updateField('clinic', event.target.value)} className={`${textInputClass} mt-1`} />
            </label>
            <label className="text-xs text-text-muted">
              Address
              <input value={form.address} onChange={event => updateField('address', event.target.value)} className={`${textInputClass} mt-1`} />
            </label>
          </div>
          <div className="flex justify-end gap-2">
            <button type="button" onClick={closeForm} className="px-4 py-2 rounded-xl bg-surface text-text-muted">Cancel</button>
            <button type="submit" className="btn-primary px-4 py-2 rounded-xl text-xs">
              {editing ? 'Save Changes' : 'Create Profile'}
            </button>
          </div>
        </form>
      )}

      <div className="relative">
        <Search className="w-4 h-4 text-text-muted absolute left-3 top-1/2 -translate-y-1/2" />
        <input value={search} onChange={event => setSearch(event.target.value)} placeholder="Search doctors by name, specialty, clinic, or phone..." className={`${textInputClass} pl-10 pr-9`} />
        <SearchClearButton value={search} onClear={() => setSearch('')} />
      </div>

      {filtered.length === 0 ? (
        <div className="p-8 rounded-3xl glass-panel text-center text-sm text-text-muted">
          {doctors.length ? 'No doctor profiles match your search.' : 'No doctor profiles yet. Add one to make it available across the app.'}
        </div>
      ) : (
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-3">
          {filtered.map(doctor => (
            <article key={doctor.id} className="p-4 rounded-2xl glass-panel flex gap-3">
              <div className="w-10 h-10 shrink-0 rounded-xl bg-accent/15 border border-accent/30 flex items-center justify-center text-accent">
                <UserRound className="w-5 h-5" />
              </div>
              <div className="min-w-0 flex-1">
                <h3 className="font-bold text-text truncate">{doctor.name}</h3>
                {(doctor.qualification || doctor.specialty) && (
                  <p className="text-xs text-text-muted mt-0.5">
                    {[doctor.qualification, doctor.specialty].filter(Boolean).join(' · ')}
                  </p>
                )}
                {doctor.phone && <p className="text-xs text-text-muted mt-2 flex items-center gap-1.5"><Phone className="w-3.5 h-3.5" />{doctor.phone}</p>}
                {doctor.clinic && <p className="text-xs text-text-muted mt-1">{doctor.clinic}</p>}
                {doctor.address && <p className="text-xs text-text-muted mt-1 flex items-start gap-1.5"><MapPin className="w-3.5 h-3.5 shrink-0 mt-0.5" />{doctor.address}</p>}
              </div>
              {canManageDoctors && (
                <div className="flex shrink-0 items-start gap-1">
                  <button type="button" onClick={() => openEditForm(doctor)} aria-label={`Edit ${doctor.name}`} className="p-2 rounded-lg text-text-muted hover:text-primary hover:bg-primary/10">
                    <Pencil className="w-4 h-4" />
                  </button>
                  <button type="button" onClick={() => handleDelete(doctor)} aria-label={`Delete ${doctor.name}`} className="p-2 rounded-lg text-text-muted hover:text-rose-600 hover:bg-rose-500/10">
                    <Trash2 className="w-4 h-4" />
                  </button>
                </div>
              )}
            </article>
          ))}
        </div>
      )}
    </div>
  );
};
