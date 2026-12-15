import { Printer } from 'lucide-react';
import React, { useMemo, useState } from 'react';
import type { ExamPackage, SchoolSettings, Student } from '../types/cbt';
import { formatParticipantNumberClient, resolveSchoolLogoSrc } from '../utils/formatters';

interface PrintDocumentsViewProps {
  school: SchoolSettings;
  students: Student[];
  packages: ExamPackage[];
  docType: 'KARTU' | 'DAFTAR_HADIR';
}

export const PrintDocumentsView: React.FC<PrintDocumentsViewProps> = ({
  school,
  students,
  packages,
  docType,
}) => {
  const [filterRoom, setFilterRoom] = useState<string>('ALL');
  const [filterClass, setFilterClass] = useState<string>('ALL');
  const [selectedPkgId, setSelectedPkgId] = useState<string>(packages[0]?.id || '');
  const [examDate, setExamDate] = useState<string>(() =>
    new Date().toLocaleDateString('id-ID', {
      weekday: 'long',
      day: '2-digit',
      month: 'long',
      year: 'numeric',
    })
  );
  const [proctorName, setProctorName] = useState<string>('........................................');

  const rooms = useMemo(() => [...new Set(students.map((s) => s.room))].sort(), [students]);
  const classes = useMemo(() => [...new Set(students.map((s) => s.class_name))].sort(), [students]);

  const filteredStudents = useMemo(() => {
    return students.filter((s) => {
      if (filterRoom !== 'ALL' && s.room !== filterRoom) return false;
      if (filterClass !== 'ALL' && s.class_name !== filterClass) return false;
      return true;
    });
  }, [students, filterRoom, filterClass]);

  const selectedPkg = packages.find((p) => p.id === selectedPkgId) || packages[0];
  const logoSrc = resolveSchoolLogoSrc(school.logo_url);

  return (
    <div className="space-y-6">
      <div className="no-print space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-4">
          <div>
            <h2 className="font-display text-xl font-bold text-slate-900">
              {docType === 'KARTU' ? 'Kartu Ujian Peserta (A4)' : 'Daftar Hadir Peserta Ujian (A4)'}
            </h2>
            <p className="text-sm text-slate-500">
              {docType === 'KARTU'
                ? 'Cetak kartu peserta ujian ukuran A4 berdasarkan ruang atau kelas.'
                : 'Cetak daftar hadir resmi lengkap dengan kolom tanda tangan, sesi, tanggal, dan mata pelajaran.'}
            </p>
          </div>

          <button
            type="button"
            onClick={() => window.print()}
            className="inline-flex items-center gap-2 rounded-lg bg-[#1D4ED8] px-5 py-2.5 text-sm font-semibold text-white hover:bg-[#1e40af]"
          >
            <Printer className="h-4 w-4" />
            Cetak / Simpan PDF (A4)
          </button>
        </div>

        <div className="rounded-xl border border-slate-200 bg-white p-4 flex flex-wrap items-center gap-4 text-xs">
          <div>
            <label className="text-slate-500 mr-1.5">Ruang:</label>
            <select
              value={filterRoom}
              onChange={(e) => setFilterRoom(e.target.value)}
              className="rounded-md border border-slate-300 bg-white px-2.5 py-1.5"
            >
              <option value="ALL">Semua Ruang</option>
              {rooms.map((r) => (
                <option key={r} value={r}>
                  {r}
                </option>
              ))}
            </select>
          </div>

          <div>
            <label className="text-slate-500 mr-1.5">Kelas:</label>
            <select
              value={filterClass}
              onChange={(e) => setFilterClass(e.target.value)}
              className="rounded-md border border-slate-300 bg-white px-2.5 py-1.5"
            >
              <option value="ALL">Semua Kelas</option>
              {classes.map((c) => (
                <option key={c} value={c}>
                  {c}
                </option>
              ))}
            </select>
          </div>

          {docType === 'DAFTAR_HADIR' && (
            <>
              <div>
                <label className="text-slate-500 mr-1.5">Paket / Mapel:</label>
                <select
                  value={selectedPkgId}
                  onChange={(e) => setSelectedPkgId(e.target.value)}
                  className="rounded-md border border-slate-300 bg-white px-2.5 py-1.5"
                >
                  {packages.map((p) => (
                    <option key={p.id} value={p.id}>
                      {p.subject} ({p.token})
                    </option>
                  ))}
                </select>
              </div>
              <input
                type="text"
                value={examDate}
                onChange={(e) => setExamDate(e.target.value)}
                placeholder="Hari, Tanggal"
                className="rounded-md border border-slate-300 bg-white px-2.5 py-1.5 w-48"
              />
              <input
                type="text"
                value={proctorName}
                onChange={(e) => setProctorName(e.target.value)}
                placeholder="Nama Pengawas Ruang"
                className="rounded-md border border-slate-300 bg-white px-2.5 py-1.5 w-44"
              />
            </>
          )}
        </div>
      </div>

      {docType === 'KARTU' ? (
        <div className="bg-white p-4 sm:p-6 rounded-xl border border-slate-200 print:border-none print:p-0">
          {filteredStudents.length === 0 ? (
            <div className="py-10 text-center text-sm text-slate-500">
              Tidak ada data peserta untuk filter yang dipilih.
            </div>
          ) : (
            <div className="grid grid-cols-1 md:grid-cols-2 print:grid-cols-2 gap-4">
              {filteredStudents.map((st) => {
                const participantNo = formatParticipantNumberClient(
                  school.participant_no_template,
                  st
                );
                return (
                  <div
                    key={st.id}
                    className="print-avoid-break rounded border-2 border-slate-900 p-3.5 text-slate-900 bg-white"
                  >
                    <div className="flex items-center gap-3 border-b-2 border-slate-900 pb-2.5">
                      <img
                        src={logoSrc}
                        alt={school.school_name}
                        referrerPolicy="no-referrer"
                        className="h-14 w-14 object-contain shrink-0"
                      />
                      <div className="min-w-0 flex-1 text-center">
                        <div className="text-xs font-bold uppercase tracking-wide leading-tight">
                          {school.school_name}
                        </div>
                        <div className="text-[10px] font-semibold text-slate-700 mt-0.5">
                          KARTU PESERTA ASESMEN BERBASIS KOMPUTER
                        </div>
                      </div>
                      <div className="w-10 shrink-0 hidden sm:block" aria-hidden="true" />
                    </div>

                    <div className="mt-2.5 flex items-start justify-between gap-3">
                      <table className="flex-1 min-w-0 text-[11px] leading-snug">
                        <tbody>
                          <tr>
                            <td className="w-24 py-0.5 text-slate-600 align-top">No. Peserta</td>
                            <td className="py-0.5 font-mono font-bold align-top">: {participantNo}</td>
                          </tr>
                          <tr>
                            <td className="py-0.5 text-slate-600 align-top">NISN</td>
                            <td className="py-0.5 font-mono font-semibold align-top">: {st.nisn}</td>
                          </tr>
                          <tr>
                            <td className="py-0.5 text-slate-600 align-top">Nama Peserta</td>
                            <td className="py-0.5 font-bold uppercase align-top">: {st.full_name}</td>
                          </tr>
                          <tr>
                            <td className="py-0.5 text-slate-600 align-top">Kelas / Jurusan</td>
                            <td className="py-0.5 align-top">
                              : {st.class_name} ({st.major})
                            </td>
                          </tr>
                          <tr>
                            <td className="py-0.5 text-slate-600 align-top">Ruang / Sesi</td>
                            <td className="py-0.5 font-semibold align-top">
                              : {st.room} · {st.session_shift}
                            </td>
                          </tr>
                        </tbody>
                      </table>

                      <div className="w-[2cm] h-[3cm] shrink-0 border border-slate-500 flex flex-col items-center justify-center text-[9px] leading-tight text-slate-500 text-center bg-slate-50/40">
                        <span>Pas Foto</span>
                        <span className="font-semibold">2 × 3 cm</span>
                      </div>
                    </div>

                    <div className="mt-3 flex items-end justify-between border-t border-slate-300 pt-2 text-[10px]">
                      <div className="text-[9px] text-slate-500 italic">
                        Token ujian dibagikan pengawas ruang
                      </div>
                      <div className="text-right">
                        <div>Kepala Sekolah / Panitia</div>
                        <div className="mt-6 font-semibold underline">____________________</div>
                      </div>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      ) : (
        <div className="bg-white p-6 sm:p-8 rounded-xl border border-slate-200 print:border-none print:p-0 text-slate-900">
          <div className="flex items-center gap-4 border-b-2 border-slate-900 pb-3">
            <img
              src={logoSrc}
              alt={school.school_name}
              referrerPolicy="no-referrer"
              className="h-16 w-16 object-contain shrink-0"
            />
            <div className="flex-1 text-center">
              <div className="text-base font-bold uppercase">{school.school_name}</div>
              <div className="text-xs font-semibold uppercase tracking-wide text-slate-700">
                DAFTAR HADIR PESERTA ASESMEN BERBASIS KOMPUTER (CBT)
              </div>
              <div className="text-[11px] text-slate-600">{school.header_subtitle}</div>
            </div>
          </div>

          <div className="mt-4 grid grid-cols-2 gap-x-6 gap-y-1 text-xs">
            <div>
              <span className="inline-block w-28 text-slate-600">Mata Pelajaran</span>: <strong>{selectedPkg?.subject || '-'}</strong>
            </div>
            <div>
              <span className="inline-block w-28 text-slate-600">Hari / Tanggal</span>: {examDate}
            </div>
            <div>
              <span className="inline-block w-28 text-slate-600">Ruang Ujian</span>: <strong>{filterRoom === 'ALL' ? 'Semua Ruang' : filterRoom}</strong>
            </div>
            <div>
              <span className="inline-block w-28 text-slate-600">Paket / Durasi</span>: {selectedPkg?.code || '-'} ({selectedPkg?.duration_minutes || 90} menit)
            </div>
          </div>

          <table className="mt-4 w-full border-collapse border border-slate-900 text-xs">
            <thead>
              <tr className="bg-slate-100">
                <th className="border border-slate-900 py-2 px-2 w-10 text-center">No</th>
                <th className="border border-slate-900 py-2 px-2.5 text-left">Nomor Peserta</th>
                <th className="border border-slate-900 py-2 px-2.5 text-left">NISN</th>
                <th className="border border-slate-900 py-2 px-2.5 text-left">Nama Peserta</th>
                <th className="border border-slate-900 py-2 px-2.5 text-left">Kelas / Sesi</th>
                <th className="border border-slate-900 py-2 px-3 text-center w-44" colSpan={2}>
                  Tanda Tangan
                </th>
              </tr>
            </thead>
            <tbody>
              {filteredStudents.length === 0 ? (
                <tr>
                  <td colSpan={7} className="border border-slate-900 py-6 text-center text-slate-500">
                    Tidak ada peserta.
                  </td>
                </tr>
              ) : (
                filteredStudents.map((st, idx) => {
                  const participantNo = formatParticipantNumberClient(
                    school.participant_no_template,
                    st
                  );
                  const isOdd = (idx + 1) % 2 === 1;
                  return (
                    <tr key={st.id} className="h-9">
                      <td className="border border-slate-900 px-2 text-center font-mono">{idx + 1}</td>
                      <td className="border border-slate-900 px-2.5 font-mono">{participantNo}</td>
                      <td className="border border-slate-900 px-2.5 font-mono">{st.nisn}</td>
                      <td className="border border-slate-900 px-2.5 font-medium">{st.full_name}</td>
                      <td className="border border-slate-900 px-2.5">
                        {st.class_name} · {st.session_shift}
                      </td>
                      <td className="border border-slate-900 px-2 w-22 text-[11px] text-slate-600">
                        {isOdd ? `${idx + 1}. ..........` : ''}
                      </td>
                      <td className="border border-slate-900 px-2 w-22 text-[11px] text-slate-600">
                        {!isOdd ? `${idx + 1}. ..........` : ''}
                      </td>
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>

          <div className="mt-8 flex justify-between text-xs px-4">
            <div>
              <div>Jumlah Peserta Terdaftar: <strong>{filteredStudents.length}</strong></div>
              <div className="mt-1">Jumlah Hadir: _______</div>
              <div className="mt-1">Jumlah Tidak Hadir: _______</div>
            </div>
            <div className="text-center min-w-[200px]">
              <div>Pengawas Ruang,</div>
              <div className="mt-14 font-semibold underline">{proctorName}</div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
