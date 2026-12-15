import React, { useEffect, useRef, useState } from 'react';
import { Plus, Stethoscope, X } from 'lucide-react';
import { DoctorProfile, OPDVisit, PatientRecord } from '../../types';
import {
  findPatientById,
  findPatientByPhone,
  getNextSequentialPatientId,
  reserveNextPatientId,
  stripPatientIdPrefix,
} from '../../utils/patientUtils';

interface AddOPDModalProps {
  isOpen: boolean;
  onClose: () => void;
  onSaveOPD: (visit: OPDVisit) => void;
  patients?: PatientRecord[];
  doctors: DoctorProfile[];
  onQuickAddPatient?: (patient: PatientRecord) => void;
}

export const AddOPDModal: React.FC<AddOPDModalProps> = ({
  isOpen,
  onClose,
  onSaveOPD,
  patients = [],
  doctors,
  onQuickAddPatient,
}) => {
  const [patientId, setPatientId] = useState(() => getNextSequentialPatientId(patients));
  const [name, setName] = useState('');
  const [ageSex, setAgeSex] = useState('');
  const [phone, setPhone] = useState('');
  const doctorList = doctors.map(doctor => doctor.name);
  const [docSelect, setDocSelect] = useState<string>(() => doctorList[0] || 'CUSTOM');
  const [customDoc, setCustomDoc] = useState('');
  const [vdate, setVdate] = useState(() => new Date().toISOString().slice(0, 10));
  const [rvdate, setRvdate] = useState(() => {
    const d = new Date();
    d.setDate(d.getDate() + 7);
    return d.toISOString().slice(0, 10);
  });
  const [btest, setBtest] = useState('');
  const [matchedPatient, setMatchedPatient] = useState<PatientRecord | null>(null);

  // Tracks the last value we auto-filled, so we can tell whether the field
  // still holds our own guess (vs. one matched to an existing patient, or
  // typed by hand) when the visit is actually saved.
  const autoFilledIdRef = useRef(patientId);

  // Refreshes the locally-guessed "next" ID shown while filling the form.
  // Deliberately does NOT touch the server: the real, collision-safe number
  // is only reserved once, in handleSubmit, right before a genuinely new
  // patient is actually saved. This used to call reserveNextPatientId()
  // (a real patient_id_seq consumption) every time the modal opened *and*
  // on every keystroke of an unmatched phone number — burning through real
  // ID numbers for a value nobody ended up using, which is why the
  // suggested ID kept jumping around while typing.
  const refreshLocalIdGuess = () => {
    const guess = getNextSequentialPatientId(patients);
    setPatientId(guess);
    autoFilledIdRef.current = guess;
  };

  // Sync the next sequential patient ID whenever the modal opens.
  useEffect(() => {
    if (isOpen) {
      if (
        !docSelect ||
        (docSelect === 'CUSTOM' && !customDoc.trim()) ||
        (docSelect !== 'CUSTOM' && !doctorList.includes(docSelect))
      ) {
        setDocSelect(doctorList[0] || 'CUSTOM');
      }
      if (!phone.trim() && !matchedPatient) {
        refreshLocalIdGuess();
      }
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isOpen]);

  if (!isOpen) return null;

  // Auto-fetch patient info when mobile number changes
  const handlePhoneChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const val = e.target.value;
    setPhone(val);

    const match = findPatientByPhone(val, patients);
    if (match) {
      setMatchedPatient(match);
      setPatientId(match.id || getNextSequentialPatientId(patients));
      setName(match.name || '');
      if (match.age || match.gender) {
        setAgeSex(`${match.age || 45} / ${match.gender || 'Male'}`);
      } else if (match.ageGender) {
        setAgeSex(match.ageGender);
      }
      const d = match.doc || match.doctor;
      if (d) {
        if (doctorList.includes(d)) {
          setDocSelect(d);
          setCustomDoc('');
        } else {
          setDocSelect('CUSTOM');
          setCustomDoc(d);
        }
      }
    } else {
      setMatchedPatient(null);
      // Show a fresh local guess for a new mobile number — no server call.
      refreshLocalIdGuess();
    }
  };

  // Auto-fetch patient info if Patient ID is entered or altered
  const handlePatientIdChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const val = stripPatientIdPrefix(e.target.value);
    setPatientId(val);

    const match = findPatientById(val, patients);
    if (match) {
      setMatchedPatient(match);
      setName(match.name || '');
      if (match.phone && match.phone !== 'N/A') setPhone(match.phone);
      if (match.age || match.gender) {
        setAgeSex(`${match.age || 45} / ${match.gender || 'Male'}`);
      } else if (match.ageGender) {
        setAgeSex(match.ageGender);
      }
      const d = match.doc || match.doctor;
      if (d) {
        if (doctorList.includes(d)) {
          setDocSelect(d);
          setCustomDoc('');
        } else {
          setDocSelect('CUSTOM');
          setCustomDoc(d);
        }
      }
    } else {
      setMatchedPatient(null);
    }
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!name.trim()) {
      alert('Please enter patient name');
      return;
    }
    if (!phone.trim()) {
      alert('Please enter patient mobile number');
      return;
    }

    const finalDoctor = docSelect === 'CUSTOM' ? (customDoc.trim() || 'Consultant Doctor') : docSelect;
    let finalPatientId = patientId.trim() || getNextSequentialPatientId(patients);
    // Field is still on our own unconfirmed guess for a patient that isn't
    // already known — reserve the real, collision-safe ID now, right before
    // it's actually persisted.
    if (!matchedPatient && patientId === autoFilledIdRef.current) {
      finalPatientId = await reserveNextPatientId(patients);
      setPatientId(finalPatientId);
      autoFilledIdRef.current = finalPatientId;
    }

    const newVisit: OPDVisit = {
      id: 'OPD-' + Date.now(),
      patientId: finalPatientId,
      name: name.trim(),
      phone: phone.trim(),
      ageSex: ageSex.trim(),
      doc: finalDoctor,
      vdate,
      rvdate,
      btest: btest.trim() || 'None',
      reminder: '3-4 Days Advance',
    };

    // If this patient isn't already in the master registry, register it
    if (!matchedPatient && onQuickAddPatient) {
      // Only record age/gender if the pharmacist actually entered them —
      // fabricating "45 / Male" for a patient whose age is genuinely unknown
      // would silently record fake demographic data as if it were real.
      const parts = ageSex.trim() ? ageSex.split('/') : [];
      const parsedAgeNum = parts[0] ? parseInt(parts[0], 10) : NaN;
      const parsedAge = !isNaN(parsedAgeNum) ? String(parsedAgeNum) : undefined;
      const parsedGender = parts[1] ? parts[1].trim() : undefined;

      const newPatientRec: PatientRecord = {
        id: finalPatientId,
        name: name.trim(),
        phone: phone.trim(),
        age: parsedAge,
        gender: parsedGender,
        ageGender: ageSex.trim() || undefined,
        addr: 'Local Area',
        address: 'Local Area',
        doc: finalDoctor,
        doctor: finalDoctor,
        reason: `OPD Consultation: ${finalDoctor} (${vdate})`,
        totalDue: 0,
        dueAmount: 0,
        lastDate: vdate,
        lastVisitDate: vdate,
        totalVisits: 1,
      };

      onQuickAddPatient(newPatientRec);
    }

    onSaveOPD(newVisit);
    onClose();
    setName('');
    setPhone('');
    setCustomDoc('');
    setMatchedPatient(null);
    refreshLocalIdGuess();
  };

  return (
    <div className="fixed inset-0 bg-[var(--color-overlay)] backdrop-blur-md z-50 flex items-center justify-center p-4">
      <div className="glass-panel rounded-3xl max-w-lg w-full p-6 space-y-4 text-xs text-text animate-in zoom-in-95 max-h-[92vh] overflow-y-auto">
        <div className="flex justify-between items-center border-b border-border pb-3">
          <h3 className="text-sm font-bold text-text flex items-center gap-2">
            <div className="w-7 h-7 rounded-lg bg-sky-500/20 border border-sky-500/30 flex items-center justify-center text-sky-600 dark:text-sky-400">
              <Stethoscope className="w-4 h-4" />
            </div>
            <span>Record OPD Patient Consultation</span>
          </h3>
          <button onClick={onClose} className="text-text-muted hover:text-text p-1 rounded-lg transition cursor-pointer">
            <X className="w-5 h-5" />
          </button>
        </div>

        <form onSubmit={handleSubmit} className="space-y-3.5">
          {/* Row 1: Mobile & Patient ID (Auto-Sequential & Auto-Fetch) */}
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
            <div className="sm:col-span-2">
              <label className="font-medium text-text-muted block mb-1">
                Patient Mobile Number *
              </label>
              <input
                type="text"
                value={phone}
                onChange={handlePhoneChange}
                placeholder="10-digit mobile number"
                className="w-full p-2.5 bg-surface border border-border rounded-xl font-mono font-bold text-text placeholder:text-text-muted outline-none focus:border-primary focus:bg-bg"
                required
                autoFocus
              />
            </div>

            <div>
              <label className="font-medium text-text-muted block mb-1">
                Patient ID <span className="text-text-muted font-normal">(Auto)</span>
              </label>
              <div className="flex items-stretch rounded-xl border border-border bg-surface focus-within:border-teal-400 focus-within:bg-bg overflow-hidden">
                <span className="flex items-center pl-2.5 pr-1 font-mono font-bold text-text-muted select-none">
                  P-
                </span>
                <input
                  type="text"
                  value={stripPatientIdPrefix(patientId)}
                  onChange={handlePatientIdChange}
                  placeholder="1"
                  className="w-full p-2.5 pl-0 bg-transparent font-mono font-bold text-teal-600 dark:text-teal-300 placeholder:text-text-muted outline-none"
                  title="Auto-generated sequential Patient ID — always unique across patients"
                />
              </div>
            </div>
          </div>

          {/* Row 2: Name & Age/Gender */}
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
            <div className="sm:col-span-2">
              <label className="font-medium text-text-muted block mb-1">
                Patient Full Name *
              </label>
              <input
                type="text"
                value={name}
                onChange={e => setName(e.target.value)}
                placeholder="e.g. Kasida Bibi"
                className="w-full p-2.5 bg-surface border border-border rounded-xl text-text placeholder:text-text-muted outline-none focus:border-primary focus:bg-bg font-medium"
                required
              />
            </div>

            <div>
              <label className="font-medium text-text-muted block mb-1">Age & Sex</label>
              <input
                type="text"
                value={ageSex}
                onChange={e => setAgeSex(e.target.value)}
                placeholder="e.g. 45 / Male"
                className="w-full p-2.5 bg-surface border border-border rounded-xl text-text placeholder:text-text-muted outline-none focus:border-primary focus:bg-bg"
              />
            </div>
          </div>

          {/* Row 3: Shared doctor profile or one-off custom name */}
          <div className="space-y-2">
            <label className="font-medium text-text-muted block">Assigned Doctor *</label>
            <select
              value={docSelect}
              onChange={e => {
                setDocSelect(e.target.value);
                if (e.target.value !== 'CUSTOM') setCustomDoc('');
              }}
              className="w-full p-2.5 bg-surface border border-border rounded-xl text-text outline-none focus:border-primary font-medium cursor-pointer"
            >
              {doctors.map(doctor => (
                <option key={doctor.id} value={doctor.name}>
                  {[doctor.name, doctor.qualification].filter(Boolean).join(' · ')}
                </option>
              ))}
              <option value="CUSTOM">+ Type Custom Doctor</option>
            </select>
            {docSelect === 'CUSTOM' && (
              <input
                type="text"
                value={customDoc}
                onChange={e => setCustomDoc(e.target.value)}
                placeholder="Enter doctor's name"
                className="w-full p-2.5 bg-sky-500/10 border border-sky-500/30 rounded-xl text-text placeholder:text-text-muted outline-none focus:border-sky-400 font-medium"
                required
              />
            )}
          </div>

          {/* Row 4: Consultation Dates */}
          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="font-medium text-text-muted block mb-1">Visit Date</label>
              <input
                type="date"
                value={vdate}
                onChange={e => setVdate(e.target.value)}
                className="w-full p-2.5 bg-surface border border-border rounded-xl font-mono text-text outline-none focus:border-primary focus:bg-bg"
                required
              />
            </div>
            <div>
              <label className="font-medium text-text-muted block mb-1">Next Re-visit Date</label>
              <input
                type="date"
                value={rvdate}
                onChange={e => setRvdate(e.target.value)}
                className="w-full p-2.5 bg-sky-500/10 border border-sky-500/30 rounded-xl font-mono font-bold text-sky-700 dark:text-sky-300 outline-none focus:border-primary"
                required
              />
            </div>
          </div>

          {/* Row 5: Tests Advised */}
          <div>
            <label className="font-medium text-text-muted block mb-1">Blood / Lab Tests Advised</label>
            <input
              type="text"
              value={btest}
              onChange={e => setBtest(e.target.value)}
              placeholder="e.g. CBC, Sugar Fasting/PP, Lipid Profile"
              className="w-full p-2.5 bg-surface border border-border rounded-xl text-text placeholder:text-text-muted outline-none focus:border-primary focus:bg-bg"
            />
          </div>

          <div className="flex justify-end gap-3 pt-3 border-t border-border">
            <button
              type="button"
              onClick={onClose}
              className="px-4 py-2 text-text-muted hover:text-text bg-surface hover:bg-bg rounded-2xl font-medium transition cursor-pointer"
            >
              Cancel
            </button>
            <button
              type="submit"
              className="px-5 py-2 bg-sky-600 hover:bg-sky-500 text-white font-bold rounded-2xl shadow-lg transition flex items-center gap-1.5 cursor-pointer"
            >
              <Plus className="w-4 h-4" />
              <span>Save OPD Patient</span>
            </button>
          </div>
        </form>
      </div>
    </div>
  );
};
