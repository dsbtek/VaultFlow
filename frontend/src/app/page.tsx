"use client";

import { useEffect, useState, useRef } from "react";

interface Database {
  id: string;
  name: string;
  engine: string;
  host: string;
  port: number;
  username: string;
  status: string;
  created_at: string;
}

interface Backup {
  id: string;
  database_id: string;
  status: string;
  size: number;
  started_at: string;
  completed_at: string | null;
  storage_path: string | null;
  type: string;
  progress: number;
  speed: number;
  compression_ratio: number;
  verification_report: string | null;
}

interface RestoreLog {
  id: string;
  backup_id: string;
  database_id: string;
  status: string;
  started_at: string;
  completed_at: string | null;
  log_message: string;
}

export default function Dashboard() {
  const [databases, setDatabases] = useState<Database[]>([]);
  const [backups, setBackups] = useState<Backup[]>([]);
  const [restoreLogs, setRestoreLogs] = useState<RestoreLog[]>([]);
  const [activeTab, setActiveTab] = useState<"dashboard" | "databases" | "backups" | "restores">("dashboard");

  // Form states for adding database
  const [newDb, setNewDb] = useState({
    name: "",
    engine: "postgres",
    host: "localhost",
    port: 5432,
    username: "postgres",
    password: "",
    backup_schedule: "manual",
  });

  const [scheduleTime, setScheduleTime] = useState("02:00");
  const [scheduleDayOfWeek, setScheduleDayOfWeek] = useState("0"); // 0 = Sunday



  // Selected backup for verification report modal
  const [selectedBackup, setSelectedBackup] = useState<Backup | null>(null);

  // API base URL
  const API_URL = "http://localhost:8000";

  // Dialog refs for native modals
  const addDbDialogRef = useRef<HTMLDialogElement>(null);
  const triggerBackupDialogRef = useRef<HTMLDialogElement>(null);
  const reportDialogRef = useRef<HTMLDialogElement>(null);

  const [selectedDbIdForBackup, setSelectedDbIdForBackup] = useState("");
  const [isSubmittingDb, setIsSubmittingDb] = useState(false);
  const [isSubmittingBackup, setIsSubmittingBackup] = useState(false);

  // Fetch data
  const fetchData = async () => {
    try {
      const [dbsRes, backupsRes, restoresRes] = await Promise.all([
        fetch(`${API_URL}/api/v1/databases`),
        fetch(`${API_URL}/api/v1/backups`),
        fetch(`${API_URL}/api/v1/restore-logs`),
      ]);

      if (dbsRes.ok) setDatabases(await dbsRes.json());
      if (backupsRes.ok) setBackups(await backupsRes.json());
      if (restoresRes.ok) setRestoreLogs(await restoresRes.json());
    } catch (err) {
      console.error("Failed to connect to VaultFlow backend API:", err);
    }
  };

  // Poll for updates (especially for running backup progress)
  useEffect(() => {
    fetchData();
    const interval = setInterval(fetchData, 2000);
    return () => clearInterval(interval);
  }, []);

  // Set default port when engine changes
  const handleEngineChange = (engine: string) => {
    let port = 5432;
    let username = "postgres";
    if (engine === "mysql") {
      port = 3306;
      username = "root";
    } else if (engine === "mariadb") {
      port = 3306;
      username = "root";
    } else if (engine === "mongodb") {
      port = 27017;
      username = "admin";
    }
    setNewDb({ ...newDb, engine, port, username });
  };

  // Register Database handler
  const handleAddDatabase = async (e: React.FormEvent) => {
    e.preventDefault();
    setIsSubmittingDb(true);

    let cronExpr = "manual";
    if (newDb.backup_schedule === "every_minute") {
      cronExpr = "every_minute";
    } else if (newDb.backup_schedule === "hourly") {
      cronExpr = "0 * * * *";
    } else if (newDb.backup_schedule === "daily") {
      const [hour, min] = scheduleTime.split(":");
      cronExpr = `${parseInt(min)} ${parseInt(hour)} * * *`;
    } else if (newDb.backup_schedule === "weekly") {
      const [hour, min] = scheduleTime.split(":");
      cronExpr = `${parseInt(min)} ${parseInt(hour)} * * ${scheduleDayOfWeek}`;
    }

    const payload = {
      ...newDb,
      backup_schedule: cronExpr
    };
    try {
      const res = await fetch(`${API_URL}/api/v1/databases`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      });
      if (res.ok) {
        // Reset form
        setNewDb({
          name: "",
          engine: "postgres",
          host: "localhost",
          port: 5432,
          username: "postgres",
          password: "",
          backup_schedule: "manual",
        });
        setScheduleTime("02:00");
        setScheduleDayOfWeek("0");
        addDbDialogRef.current?.close();


        fetchData();
      } else {
        const data = await res.json();
        alert(`Error: ${data.detail || "Failed to create database"}`);
      }
    } catch (err) {
      alert("Failed to submit request. Is the backend API running?");
    } finally {
      setIsSubmittingDb(false);
    }
  };

  // Trigger manual backup
  const handleTriggerBackup = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedDbIdForBackup) return;
    setIsSubmittingBackup(true);
    try {
      const res = await fetch(`${API_URL}/api/v1/backups`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ database_id: selectedDbIdForBackup }),
      });
      if (res.ok) {
        triggerBackupDialogRef.current?.close();
        setActiveTab("dashboard");
        fetchData();
      } else {
        const data = await res.json();
        alert(`Error: ${data.detail || "Failed to trigger backup"}`);
      }
    } catch (err) {
      alert("Failed to trigger backup. Check backend connectivity.");
    } finally {
      setIsSubmittingBackup(false);
    }
  };

  // Trigger database delete
  const handleDeleteDatabase = async (id: string) => {
    if (!confirm("Are you sure you want to delete this database? All history logs will be lost.")) return;
    try {
      const res = await fetch(`${API_URL}/api/v1/databases/${id}`, {
        method: "DELETE",
      });
      if (res.ok) {
        fetchData();
      }
    } catch (err) {
      console.error(err);
    }
  };

  // Trigger restore point
  const handleTriggerRestore = async (backupId: string) => {
    if (!confirm("Warning: Restoring this backup will overwrite current database state. Proceed?")) return;
    try {
      const res = await fetch(`${API_URL}/api/v1/backups/${backupId}/restore`, {
        method: "POST",
      });
      if (res.ok) {
        alert("Restore process initiated. Check Restores tab for status.");
        setActiveTab("restores");
        fetchData();
      }
    } catch (err) {
      console.error(err);
    }
  };

  // Format bytes
  const formatBytes = (bytes: number) => {
    if (bytes === 0) return "0 Bytes";
    const k = 1024;
    const sizes = ["Bytes", "KB", "MB", "GB", "TB"];
    const i = Math.floor(Math.log(bytes) / Math.log(k));
    return parseFloat((bytes / Math.pow(k, i)).toFixed(2)) + " " + sizes[i];
  };

  // Format speed (bytes/sec)
  const formatSpeed = (bytesPerSec: number) => {
    if (!bytesPerSec || bytesPerSec === 0) return "0 B/s";
    return formatBytes(bytesPerSec) + "/s";
  };

  // Helpers for stats calculations
  const totalBackups = backups.length;
  const completedBackups = backups.filter(b => ["completed", "verified"].includes(b.status)).length;
  const successRate = totalBackups > 0 ? ((completedBackups / totalBackups) * 100).toFixed(1) : "100";
  const totalStorageSize = backups.reduce((sum, b) => sum + (b.size || 0), 0);
  const activeDbsCount = databases.length;
  const runningBackups = backups.filter(b => b.status === "running");

  return (
    <div className="min-h-screen bg-[#07090e] text-zinc-100 font-sans selection:bg-indigo-500 selection:text-white">
      {/* Background radial gradients for premium feel */}
      <div className="fixed inset-0 pointer-events-none overflow-hidden z-0">
        <div className="absolute top-[-10%] left-[-10%] w-[50%] h-[50%] rounded-full bg-indigo-500/10 blur-[120px]" />
        <div className="absolute bottom-[-10%] right-[-10%] w-[50%] h-[50%] rounded-full bg-teal-500/10 blur-[120px]" />
      </div>

      <div className="relative z-10">
        {/* Navigation Bar */}
        <header className="sticky top-0 z-50 backdrop-blur-md bg-[#07090e]/75 border-b border-zinc-800/80 transition-colors duration-200">
          <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 h-16 flex items-center justify-between">
            <div className="flex items-center space-x-3">
              {/* Logo icon */}
              <div className="h-9 w-9 rounded-lg bg-gradient-to-tr from-indigo-500 to-teal-400 flex items-center justify-center shadow-lg shadow-indigo-500/25">
                <svg className="w-5 h-5 text-[#07090e]" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2.5}>
                  <path strokeLinecap="round" strokeLinejoin="round" d="M8 7v8a2 2 0 002 2h6M8 7V5a2 2 0 012-2h4.586a1 1 0 01.707.293l4.414 4.414a1 1 0 01.293.707V15a2 2 0 01-2 2h-2M8 7H6a2 2 0 00-2 2v10a2 2 0 002 2h8a2 2 0 002-2v-2" />
                </svg>
              </div>
              <span className="text-xl font-bold bg-clip-text text-transparent bg-gradient-to-r from-white via-zinc-200 to-zinc-400">
                Vault<span className="text-indigo-400 font-extrabold">Flow</span>
              </span>
            </div>

            <nav className="flex space-x-1">
              {(["dashboard", "databases", "backups", "restores"] as const).map((tab) => (
                <button
                  key={tab}
                  onClick={() => setActiveTab(tab)}
                  className={`px-4 py-2 rounded-lg text-sm font-medium transition-all duration-200 ${
                    activeTab === tab
                      ? "bg-indigo-500/10 text-indigo-400 border border-indigo-500/20"
                      : "text-zinc-400 hover:text-zinc-200 hover:bg-zinc-800/30 border border-transparent"
                  }`}
                >
                  {tab.charAt(0).toUpperCase() + tab.slice(1)}
                </button>
              ))}
            </nav>

            <div>
              <button
                onClick={() => addDbDialogRef.current?.showModal()}
                className="bg-indigo-600 hover:bg-indigo-500 text-white font-semibold text-sm px-4 py-2 rounded-lg transition-all duration-200 hover:shadow-lg hover:shadow-indigo-500/20"
              >
                + Register DB
              </button>
            </div>
          </div>
        </header>

        {/* Dashboard Body */}
        <main className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-8">
          {/* Dashboard Tab Content */}
          {activeTab === "dashboard" && (
            <div className="space-y-8 animate-fade-in">
              {/* Quick Summary Cards */}
              <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-6">
                <div className="backdrop-blur-md bg-zinc-900/40 border border-zinc-800/60 p-6 rounded-2xl flex items-center justify-between">
                  <div>
                    <p className="text-xs font-semibold text-zinc-500 uppercase tracking-wider">Success Rate</p>
                    <h3 className="text-3xl font-bold mt-1 text-teal-400">{successRate}%</h3>
                  </div>
                  <div className="p-3 bg-teal-500/10 rounded-xl text-teal-400 border border-teal-500/15">
                    <svg className="w-6 h-6" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}>
                      <path strokeLinecap="round" strokeLinejoin="round" d="M9 12l2 2 4-4m6 2a9 9 0 11-18 0 9 9 0 0118 0z" />
                    </svg>
                  </div>
                </div>

                <div className="backdrop-blur-md bg-zinc-900/40 border border-zinc-800/60 p-6 rounded-2xl flex items-center justify-between">
                  <div>
                    <p className="text-xs font-semibold text-zinc-500 uppercase tracking-wider">Active Databases</p>
                    <h3 className="text-3xl font-bold mt-1 text-white">{activeDbsCount}</h3>
                  </div>
                  <div className="p-3 bg-indigo-500/10 rounded-xl text-indigo-400 border border-indigo-500/15">
                    <svg className="w-6 h-6" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}>
                      <path strokeLinecap="round" strokeLinejoin="round" d="M4 7v10c0 2.21 3.582 4 8 4s8-1.79 8-4V7M4 7c0 2.21 3.582 4 8 4s8-1.79 8-4M4 7c0-2.21 3.582-4 8-4s8 1.79 8 4m0 5c0 2.21-3.582 4-8 4s-8-1.79-8-4" />
                    </svg>
                  </div>
                </div>

                <div className="backdrop-blur-md bg-zinc-900/40 border border-zinc-800/60 p-6 rounded-2xl flex items-center justify-between">
                  <div>
                    <p className="text-xs font-semibold text-zinc-500 uppercase tracking-wider">Storage Consumed</p>
                    <h3 className="text-3xl font-bold mt-1 text-indigo-300">{formatBytes(totalStorageSize)}</h3>
                  </div>
                  <div className="p-3 bg-purple-500/10 rounded-xl text-purple-400 border border-purple-500/15">
                    <svg className="w-6 h-6" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}>
                      <path strokeLinecap="round" strokeLinejoin="round" d="M3 15a4 4 0 004 4h9a5 5 0 10-.1-9.999 5.002 5.002 0 10-9.78 2.096A4.001 4.001 0 003 15z" />
                    </svg>
                  </div>
                </div>

                <div className="backdrop-blur-md bg-zinc-900/40 border border-zinc-800/60 p-6 rounded-2xl flex items-center justify-between">
                  <div>
                    <p className="text-xs font-semibold text-zinc-500 uppercase tracking-wider">Total Backups</p>
                    <h3 className="text-3xl font-bold mt-1 text-zinc-200">{totalBackups}</h3>
                  </div>
                  <div className="p-3 bg-zinc-800 rounded-xl text-zinc-400 border border-zinc-700/50">
                    <svg className="w-6 h-6" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}>
                      <path strokeLinecap="round" strokeLinejoin="round" d="M12 8v4l3 3m6-3a9 9 0 11-18 0 9 9 0 0118 0z" />
                    </svg>
                  </div>
                </div>
              </div>

              {/* Running Backups Alert Bar */}
              {runningBackups.map(rb => {
                const db = databases.find(d => d.id === rb.database_id);
                return (
                  <div key={rb.id} className="backdrop-blur-md bg-indigo-950/20 border border-indigo-500/30 p-6 rounded-2xl animate-pulse flex flex-col md:flex-row md:items-center justify-between gap-4">
                    <div className="flex items-center space-x-4">
                      <div className="h-10 w-10 bg-indigo-500/20 rounded-xl flex items-center justify-center text-indigo-400">
                        <svg className="w-6 h-6 animate-spin" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}>
                          <path strokeLinecap="round" strokeLinejoin="round" d="M4 4v5h.582m15.356 2A8.001 8.001 0 1121.21 8M3 9h4.518" />
                        </svg>
                      </div>
                      <div>
                        <span className="text-xs font-semibold uppercase tracking-wider text-indigo-400">Running Backup Job</span>
                        <h4 className="text-lg font-bold text-white mt-0.5">{db?.name || "Active Database"}</h4>
                      </div>
                    </div>
                    <div className="flex-1 max-w-md">
                      <div className="flex justify-between text-xs text-zinc-400 mb-1 font-semibold">
                        <span>Progress: {rb.progress}%</span>
                        <span>Estimating Speed...</span>
                      </div>
                      <div className="w-full bg-zinc-800 rounded-full h-2 overflow-hidden border border-zinc-700">
                        <div className="bg-gradient-to-r from-indigo-500 to-teal-400 h-2 rounded-full transition-all duration-300" style={{ width: `${rb.progress}%` }} />
                      </div>
                    </div>
                  </div>
                );
              })}

              <div className="grid grid-cols-1 lg:grid-cols-3 gap-8">
                {/* Database List Overview */}
                <div className="backdrop-blur-md bg-zinc-900/40 border border-zinc-800/60 p-6 rounded-2xl lg:col-span-2 space-y-6">
                  <div className="flex items-center justify-between">
                    <h3 className="text-lg font-bold text-white flex items-center space-x-2">
                      <span className="h-2.5 w-2.5 rounded-full bg-indigo-500" />
                      <span>Monitored Databases</span>
                    </h3>
                    <button
                      onClick={() => triggerBackupDialogRef.current?.showModal()}
                      className="text-xs bg-indigo-600 hover:bg-indigo-500 text-white font-semibold px-3 py-1.5 rounded-lg transition"
                    >
                      Trigger Manual Backup
                    </button>
                  </div>

                  {databases.length === 0 ? (
                    <div className="text-center py-12 border border-dashed border-zinc-800 rounded-xl">
                      <p className="text-zinc-500 text-sm">No databases registered yet.</p>
                      <button
                        onClick={() => addDbDialogRef.current?.showModal()}
                        className="mt-3 text-xs text-indigo-400 hover:text-indigo-300 font-semibold"
                      >
                        + Register your first database
                      </button>
                    </div>
                  ) : (
                    <div className="overflow-x-auto">
                      <table className="w-full text-left border-collapse">
                        <thead>
                          <tr className="border-b border-zinc-800/80 text-xs font-semibold text-zinc-400">
                            <th className="pb-3">Name</th>
                            <th className="pb-3">Engine</th>
                            <th className="pb-3">Host & Port</th>
                            <th className="pb-3">Backup Schedule</th>
                            <th className="pb-3">Status</th>
                            <th className="pb-3 text-right">Actions</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-zinc-800/50 text-sm">
                          {databases.map((db) => (
                            <tr key={db.id} className="hover:bg-zinc-800/10">
                              <td className="py-4 font-semibold text-white">{db.name}</td>
                              <td className="py-4">
                                <span className="text-xs bg-zinc-800 px-2 py-1 rounded text-zinc-300 font-mono font-semibold uppercase">{db.engine}</span>
                              </td>
                              <td className="py-4 text-zinc-400 font-mono text-xs">{db.host}:{db.port}</td>
                              <td className="py-4 text-zinc-300 font-mono text-xs capitalize">{db.backup_schedule.replace("_", " ")}</td>
                              <td className="py-4">
                                <span className={`inline-flex items-center space-x-1.5 text-xs font-semibold ${
                                  db.agent_status === "online" ? "text-teal-400" : "text-zinc-500"
                                }`}>
                                  <span className={`h-2 w-2 rounded-full ${
                                    db.agent_status === "online" ? "bg-teal-400 animate-ping" : "bg-zinc-650"
                                  }`} />
                                  <span>{db.agent_status === "online" ? "Online" : "Offline"}</span>
                                </span>
                              </td>
                              <td className="py-4 text-right">
                                <div className="flex items-center justify-end space-x-2">
                                  <button
                                    onClick={() => {
                                      setSelectedDbIdForBackup(db.id);
                                      triggerBackupDialogRef.current?.showModal();
                                    }}
                                    className="text-xs bg-zinc-800 hover:bg-zinc-700 text-zinc-200 px-2.5 py-1.2 rounded-lg transition"
                                  >
                                    Backup
                                  </button>
                                  <button
                                    onClick={() => handleDeleteDatabase(db.id)}
                                    className="text-xs hover:bg-red-500/10 text-red-400 p-1.5 rounded-lg transition"
                                    title="Delete database registration"
                                  >
                                    <svg className="w-4 h-4" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                                      <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M19 7l-.867 12.142A2 2 0 0116.138 21H7.862a2 2 0 01-1.995-1.858L5 7m5 4v6m4-6v6m1-10V4a1 1 0 00-1-1h-4a1 1 0 00-1 1v3M4 7h16" />
                                    </svg>
                                  </button>
                                </div>
                              </td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  )}
                </div>

                {/* Storage Activity Summary */}
                <div className="backdrop-blur-md bg-zinc-900/40 border border-zinc-800/60 p-6 rounded-2xl flex flex-col justify-between">
                  <div className="space-y-4">
                    <h3 className="text-lg font-bold text-white flex items-center space-x-2">
                      <span className="h-2.5 w-2.5 rounded-full bg-purple-500" />
                      <span>Backup Verification Health</span>
                    </h3>
                    <p className="text-xs text-zinc-400">Automated restore checkup runs instantly after storage uploads.</p>
                  </div>

                  {/* Circle SVG Progress or visual metric */}
                  <div className="flex justify-center items-center py-6">
                    <div className="relative flex items-center justify-center">
                      {/* SVG Circle */}
                      <svg className="w-32 h-32 transform -rotate-90">
                        <circle cx="64" cy="64" r="54" stroke="#1f2937" strokeWidth="10" fill="transparent" />
                        <circle
                          cx="64"
                          cy="64"
                          r="54"
                          stroke="#10b981"
                          strokeWidth="10"
                          fill="transparent"
                          strokeDasharray={339.29}
                          strokeDashoffset={339.29 - (339.29 * parseFloat(successRate)) / 100}
                          className="transition-all duration-1000"
                        />
                      </svg>
                      <div className="absolute text-center">
                        <span className="text-2xl font-black text-white">{successRate}%</span>
                        <span className="block text-[10px] text-zinc-500 font-bold uppercase tracking-wider mt-0.5">Verified</span>
                      </div>
                    </div>
                  </div>

                  <div className="border-t border-zinc-800/60 pt-4 text-xs text-zinc-400 flex items-center justify-between">
                    <span>Healthy backups: {completedBackups}</span>
                    <span>Total backups: {totalBackups}</span>
                  </div>
                </div>
              </div>

              {/* Recent Backups Table */}
              <div className="backdrop-blur-md bg-zinc-900/40 border border-zinc-800/60 p-6 rounded-2xl space-y-4">
                <h3 className="text-lg font-bold text-white flex items-center space-x-2">
                  <span className="h-2.5 w-2.5 rounded-full bg-teal-400" />
                  <span>Recent Orchestrated Backups</span>
                </h3>

                {backups.length === 0 ? (
                  <p className="text-zinc-500 text-sm text-center py-8">No backup history available.</p>
                ) : (
                  <div className="overflow-x-auto">
                    <table className="w-full text-left border-collapse">
                      <thead>
                        <tr className="border-b border-zinc-800/80 text-xs font-semibold text-zinc-400">
                          <th className="pb-3">Database</th>
                          <th className="pb-3">Started</th>
                          <th className="pb-3">Size</th>
                          <th className="pb-3">Upload Speed</th>
                          <th className="pb-3">Status</th>
                          <th className="pb-3 text-right">Verification</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-zinc-800/50 text-sm">
                        {backups.slice(0, 5).map((b) => {
                          const db = databases.find(d => d.id === b.database_id);
                          return (
                            <tr key={b.id} className="hover:bg-zinc-800/10">
                              <td className="py-4 font-semibold text-white">{db?.name || "Unknown Database"}</td>
                              <td className="py-4 text-zinc-400 font-mono text-xs">{new Date(b.started_at).toLocaleString()}</td>
                              <td className="py-4 text-zinc-300 font-mono text-xs">{b.size ? formatBytes(b.size) : "-"}</td>
                              <td className="py-4 text-zinc-300 font-mono text-xs">{b.speed ? formatSpeed(b.speed) : "-"}</td>
                              <td className="py-4">
                                <span className={`inline-flex items-center px-2 py-0.5 rounded-full text-xs font-semibold ${
                                  b.status === "completed" || b.status === "verified" ? "bg-teal-500/10 text-teal-400 border border-teal-500/15" :
                                  b.status === "running" ? "bg-indigo-500/10 text-indigo-400 border border-indigo-500/15 animate-pulse" :
                                  "bg-red-500/10 text-red-400 border border-red-500/15"
                                }`}>
                                  {b.status}
                                </span>
                              </td>
                              <td className="py-4 text-right">
                                <div className="flex items-center justify-end space-x-2">
                                  {b.verification_report && (
                                    <button
                                      onClick={() => {
                                        setSelectedBackup(b);
                                        reportDialogRef.current?.showModal();
                                      }}
                                      className="text-xs bg-indigo-500/10 hover:bg-indigo-500/20 text-indigo-400 border border-indigo-500/20 px-2.5 py-1 rounded-lg transition"
                                    >
                                      Report
                                    </button>
                                  )}
                                  {["completed", "verified"].includes(b.status) && (
                                    <button
                                      onClick={() => handleTriggerRestore(b.id)}
                                      className="text-xs bg-zinc-800 hover:bg-zinc-700 text-zinc-200 px-2.5 py-1 rounded-lg transition"
                                    >
                                      Restore
                                    </button>
                                  )}
                                </div>
                              </td>
                            </tr>
                          );
                        })}
                      </tbody>
                    </table>
                  </div>
                )}
              </div>
            </div>
          )}

          {/* Databases Tab */}
          {activeTab === "databases" && (
            <div className="space-y-6 animate-fade-in">
              <div className="flex justify-between items-center">
                <div>
                  <h2 className="text-xl font-bold text-white">Registered Connections</h2>
                  <p className="text-sm text-zinc-400">Manage database connection configurations securely.</p>
                </div>
                <button
                  onClick={() => addDbDialogRef.current?.showModal()}
                  className="bg-indigo-600 hover:bg-indigo-500 text-white font-semibold text-sm px-4 py-2 rounded-lg transition"
                >
                  + Add Database
                </button>
              </div>

              <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
                {databases.map((db) => (
                  <div key={db.id} className="backdrop-blur-md bg-zinc-900/40 border border-zinc-800/60 p-6 rounded-2xl flex flex-col justify-between hover:border-zinc-700 transition duration-300">
                    <div className="space-y-4">
                      <div className="flex items-center justify-between">
                        <span className="text-xs bg-zinc-800 px-2.5 py-1 rounded-full text-zinc-300 font-mono font-bold uppercase">{db.engine}</span>
                        <span className={`inline-flex items-center text-xs font-semibold ${
                          db.agent_status === "online" ? "text-teal-400" : "text-zinc-500"
                        }`}>
                          <span className={`h-1.5 w-1.5 rounded-full mr-1.5 ${
                            db.agent_status === "online" ? "bg-teal-400 animate-pulse" : "bg-zinc-600"
                          }`} />
                          <span>{db.agent_status === "online" ? "Agent Online" : "Agent Offline"}</span>
                        </span>
                      </div>
                      <div>
                        <h4 className="text-lg font-bold text-white">{db.name}</h4>
                        <p className="text-xs text-zinc-400 font-mono mt-1">{db.host}:{db.port}</p>
                        <div className="flex items-center space-x-2 mt-3">
                          <span className="text-[10px] font-bold uppercase tracking-wider text-zinc-500">Schedule:</span>
                          <span className="text-[10px] font-mono font-semibold px-2 py-0.5 bg-indigo-500/10 text-indigo-400 border border-indigo-500/10 rounded-md capitalize">{db.backup_schedule.replace("_", " ")}</span>
                        </div>
                        <div className="mt-4 p-3 bg-zinc-950/80 border border-zinc-850/50 rounded-xl space-y-2">
                          <div className="flex justify-between items-center">
                            <span className="text-[10px] font-bold text-zinc-500 uppercase tracking-wider">Agent Daemon Start Command</span>
                            <button
                              onClick={() => {
                                navigator.clipboard.writeText(`python3 agent/backup_agent.py --agent-token ${db.agent_token} --server-url http://localhost:8000`);
                                alert("Command copied to clipboard!");
                              }}
                              className="text-[10px] text-indigo-400 hover:text-indigo-300 font-semibold"
                            >
                              Copy
                            </button>
                          </div>
                          <code className="block text-[10px] font-mono bg-zinc-950 p-2 rounded text-zinc-400 overflow-x-auto select-all leading-relaxed whitespace-nowrap">
                            python3 agent/backup_agent.py --agent-token {db.agent_token} --server-url http://localhost:8000
                          </code>
                        </div>
                      </div>
                    </div>

                    <div className="flex items-center justify-between pt-6 border-t border-zinc-850 mt-6 text-xs text-zinc-500">
                      <span>Added: {new Date(db.created_at).toLocaleDateString()}</span>
                      <div className="flex items-center space-x-2">
                        <button
                          onClick={() => {
                            setSelectedDbIdForBackup(db.id);
                            triggerBackupDialogRef.current?.showModal();
                          }}
                          className="bg-indigo-600/15 hover:bg-indigo-600/30 text-indigo-400 font-semibold px-3 py-1.5 rounded-lg border border-indigo-500/10 transition"
                        >
                          Backup Now
                        </button>
                        <button
                          onClick={() => handleDeleteDatabase(db.id)}
                          className="bg-red-500/10 hover:bg-red-500/20 text-red-400 font-semibold p-2 rounded-lg transition"
                        >
                          <svg className="w-4 h-4" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                            <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M19 7l-.867 12.142A2 2 0 0116.138 21H7.862a2 2 0 01-1.995-1.858L5 7m5 4v6m4-6v6m1-10V4a1 1 0 00-1-1h-4a1 1 0 00-1 1v3M4 7h16" />
                          </svg>
                        </button>
                      </div>
                    </div>
                  </div>
                ))}
              </div>
            </div>
          )}

          {/* Backups Tab */}
          {activeTab === "backups" && (
            <div className="backdrop-blur-md bg-zinc-900/40 border border-zinc-800/60 p-6 rounded-2xl space-y-6 animate-fade-in">
              <div>
                <h2 className="text-xl font-bold text-white">Full Backup History Catalog</h2>
                <p className="text-sm text-zinc-400">Search, verify, and restore connection point snapshots.</p>
              </div>

              <div className="overflow-x-auto">
                <table className="w-full text-left border-collapse">
                  <thead>
                    <tr className="border-b border-zinc-800/80 text-xs font-semibold text-zinc-400">
                      <th className="pb-3">Backup ID</th>
                      <th className="pb-3">Database</th>
                      <th className="pb-3">Timestamp</th>
                      <th className="pb-3">Size</th>
                      <th className="pb-3">Type</th>
                      <th className="pb-3">Status</th>
                      <th className="pb-3 text-right">Actions</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-zinc-800/50 text-sm">
                    {backups.map((b) => {
                      const db = databases.find(d => d.id === b.database_id);
                      return (
                        <tr key={b.id} className="hover:bg-zinc-800/10">
                          <td className="py-4 text-xs font-mono text-zinc-400">{b.id.substring(0, 8)}...</td>
                          <td className="py-4 font-semibold text-white">{db?.name || "Unknown"}</td>
                          <td className="py-4 text-zinc-400 font-mono text-xs">{new Date(b.started_at).toLocaleString()}</td>
                          <td className="py-4 text-zinc-300 font-mono text-xs">{b.size ? formatBytes(b.size) : "-"}</td>
                          <td className="py-4 text-xs font-semibold text-zinc-400 capitalize">{b.type}</td>
                          <td className="py-4">
                            <span className={`inline-flex items-center px-2 py-0.5 rounded-full text-xs font-semibold ${
                              b.status === "completed" || b.status === "verified" ? "bg-teal-500/10 text-teal-400 border border-teal-500/15" :
                              b.status === "running" ? "bg-indigo-500/10 text-indigo-400 border border-indigo-500/15 animate-pulse" :
                              "bg-red-500/10 text-red-400 border border-red-500/15"
                            }`}>
                              {b.status}
                            </span>
                          </td>
                          <td className="py-4 text-right">
                            <div className="flex items-center justify-end space-x-2">
                              {b.verification_report && (
                                <button
                                  onClick={() => {
                                    setSelectedBackup(b);
                                    reportDialogRef.current?.showModal();
                                  }}
                                  className="text-xs bg-indigo-500/10 hover:bg-indigo-500/20 text-indigo-400 border border-indigo-500/20 px-2.5 py-1 rounded-lg transition"
                                >
                                  Report
                                </button>
                              )}
                              {["completed", "verified"].includes(b.status) && (
                                <button
                                  onClick={() => handleTriggerRestore(b.id)}
                                  className="text-xs bg-zinc-800 hover:bg-zinc-700 text-zinc-200 px-2.5 py-1.2 rounded-lg transition"
                                >
                                  Restore
                                </button>
                              )}
                            </div>
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            </div>
          )}

          {/* Restores Tab */}
          {activeTab === "restores" && (
            <div className="backdrop-blur-md bg-zinc-900/40 border border-zinc-800/60 p-6 rounded-2xl space-y-6 animate-fade-in">
              <div>
                <h2 className="text-xl font-bold text-white">Restore Audit Trails</h2>
                <p className="text-sm text-zinc-400">Track and monitor Point-In-Time recovery and database override operations.</p>
              </div>

              {restoreLogs.length === 0 ? (
                <p className="text-zinc-500 text-sm text-center py-8">No recovery events recorded.</p>
              ) : (
                <div className="overflow-x-auto">
                  <table className="w-full text-left border-collapse">
                    <thead>
                      <tr className="border-b border-zinc-800/80 text-xs font-semibold text-zinc-400">
                        <th className="pb-3">Triggered At</th>
                        <th className="pb-3">Target DB</th>
                        <th className="pb-3">Backup Snapshot ID</th>
                        <th className="pb-3">Message</th>
                        <th className="pb-3">Status</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-zinc-800/50 text-sm">
                      {restoreLogs.map((l) => {
                        const db = databases.find(d => d.id === l.database_id);
                        return (
                          <tr key={l.id} className="hover:bg-zinc-800/10">
                            <td className="py-4 text-zinc-400 font-mono text-xs">{new Date(l.started_at).toLocaleString()}</td>
                            <td className="py-4 font-semibold text-white">{db?.name || "Unknown"}</td>
                            <td className="py-4 text-xs font-mono text-zinc-400">{l.backup_id}</td>
                            <td className="py-4 text-zinc-300 font-semibold">{l.log_message}</td>
                            <td className="py-4">
                              <span className={`inline-flex items-center px-2 py-0.5 rounded-full text-xs font-semibold ${
                                l.status === "completed" ? "bg-teal-500/10 text-teal-400 border border-teal-500/15" :
                                l.status === "running" ? "bg-indigo-500/10 text-indigo-400 border border-indigo-500/15 animate-pulse" :
                                "bg-red-500/10 text-red-400 border border-red-500/15"
                              }`}>
                                {l.status}
                              </span>
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              )}
            </div>
          )}
        </main>
      </div>

      {/* --- NATIVE MODAL DIALOGS WITH MODERN STARTING-STYLE TRANSITIONS --- */}

      {/* 1. Register Database Modal */}
      <dialog
        ref={addDbDialogRef}
        closedby="any"
        aria-labelledby="addDbTitle"
        className="backdrop:bg-black/60 backdrop:backdrop-blur-sm bg-zinc-900 border border-zinc-800 p-8 rounded-2xl w-full max-w-md text-zinc-200 outline-none select-none shadow-2xl transition-all duration-300 scale-95 opacity-0 open:scale-100 open:opacity-100 @starting-style:open:scale-95 @starting-style:open:opacity-0"
      >
        <div className="flex justify-between items-center mb-6">
          <h3 id="addDbTitle" className="text-xl font-bold text-white">Register Connection</h3>
          <button
            onClick={() => addDbDialogRef.current?.close()}
            className="text-zinc-400 hover:text-white transition"
          >
            <svg className="w-5 h-5" fill="none" viewBox="0 0 24 24" stroke="currentColor">
              <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2.5} d="M6 18L18 6M6 6l12 12" />
            </svg>
          </button>
        </div>

        <form onSubmit={handleAddDatabase} className="space-y-4 text-sm">
          <div>
            <label className="block text-xs font-semibold text-zinc-400 mb-1.5">Connection Nickname</label>
            <input
              type="text"
              required
              placeholder="e.g. Production PostgreSQL"
              value={newDb.name}
              onChange={(e) => setNewDb({ ...newDb, name: e.target.value })}
              className="w-full bg-zinc-950 border border-zinc-800 rounded-lg p-2.5 text-zinc-200 focus:outline-none focus:border-indigo-500 transition"
            />
          </div>

          <div className="grid grid-cols-2 gap-4">
            <div>
              <label className="block text-xs font-semibold text-zinc-400 mb-1.5">Database Engine</label>
              <select
                value={newDb.engine}
                onChange={(e) => handleEngineChange(e.target.value)}
                className="w-full bg-zinc-950 border border-zinc-800 rounded-lg p-2.5 text-zinc-200 focus:outline-none focus:border-indigo-500 transition"
              >
                <option value="postgres">PostgreSQL</option>
                <option value="mysql">MySQL</option>
                <option value="mariadb">MariaDB</option>
                <option value="mongodb">MongoDB</option>
              </select>
            </div>
            <div>
              <label className="block text-xs font-semibold text-zinc-400 mb-1.5">Port</label>
              <input
                type="number"
                required
                value={newDb.port}
                onChange={(e) => setNewDb({ ...newDb, port: parseInt(e.target.value) || 0 })}
                className="w-full bg-zinc-950 border border-zinc-800 rounded-lg p-2.5 text-zinc-200 focus:outline-none focus:border-indigo-500 transition font-mono"
              />
            </div>
          </div>

          <div>
            <label className="block text-xs font-semibold text-zinc-400 mb-1.5">Host address</label>
            <input
              type="text"
              required
              value={newDb.host}
              onChange={(e) => setNewDb({ ...newDb, host: e.target.value })}
              className="w-full bg-zinc-950 border border-zinc-800 rounded-lg p-2.5 text-zinc-200 focus:outline-none focus:border-indigo-500 transition font-mono"
            />
          </div>

          <div className="grid grid-cols-2 gap-4">
            <div>
              <label className="block text-xs font-semibold text-zinc-400 mb-1.5">Username</label>
              <input
                type="text"
                required
                value={newDb.username}
                onChange={(e) => setNewDb({ ...newDb, username: e.target.value })}
                className="w-full bg-zinc-950 border border-zinc-800 rounded-lg p-2.5 text-zinc-200 focus:outline-none focus:border-indigo-500 transition font-mono"
              />
            </div>
            <div>
              <label className="block text-xs font-semibold text-zinc-400 mb-1.5">Password</label>
              <input
                type="password"
                required
                value={newDb.password}
                onChange={(e) => setNewDb({ ...newDb, password: e.target.value })}
                className="w-full bg-zinc-950 border border-zinc-800 rounded-lg p-2.5 text-zinc-200 focus:outline-none focus:border-indigo-500 transition font-mono"
              />
            </div>
          </div>

          <div className="grid grid-cols-2 gap-4">
            <div>
              <label className="block text-xs font-semibold text-zinc-400 mb-1.5">Backup Schedule</label>
              <select
                value={newDb.backup_schedule}
                onChange={(e) => setNewDb({ ...newDb, backup_schedule: e.target.value })}
                className="w-full bg-zinc-950 border border-zinc-800 rounded-lg p-2.5 text-zinc-200 focus:outline-none focus:border-indigo-500 transition"
              >
                <option value="manual">Manual</option>
                <option value="every_minute">Every Minute (Test)</option>
                <option value="hourly">Hourly</option>
                <option value="daily">Daily</option>
                <option value="weekly">Weekly</option>
              </select>
            </div>
            {(newDb.backup_schedule === "daily" || newDb.backup_schedule === "weekly") && (
              <div>
                <label className="block text-xs font-semibold text-zinc-400 mb-1.5">Preferred Run Time</label>
                <input
                  type="time"
                  required
                  value={scheduleTime}
                  onChange={(e) => setScheduleTime(e.target.value)}
                  className="w-full bg-zinc-950 border border-zinc-800 rounded-lg p-2.5 text-zinc-200 focus:outline-none focus:border-indigo-500 transition font-mono text-sm"
                />
              </div>
            )}
          </div>

          {newDb.backup_schedule === "weekly" && (
            <div>
              <label className="block text-xs font-semibold text-zinc-400 mb-1.5">Day of the Week</label>
              <select
                value={scheduleDayOfWeek}
                onChange={(e) => setScheduleDayOfWeek(e.target.value)}
                className="w-full bg-zinc-950 border border-zinc-800 rounded-lg p-2.5 text-zinc-200 focus:outline-none focus:border-indigo-500 transition"
              >
                <option value="0">Sunday</option>
                <option value="1">Monday</option>
                <option value="2">Tuesday</option>
                <option value="3">Wednesday</option>
                <option value="4">Thursday</option>
                <option value="5">Friday</option>
                <option value="6">Saturday</option>
              </select>
            </div>
          )}

          <div className="pt-4 flex space-x-3">
            <button
              type="button"
              onClick={() => addDbDialogRef.current?.close()}
              className="w-1/2 bg-zinc-850 hover:bg-zinc-800 text-zinc-300 font-semibold py-2.5 rounded-lg border border-zinc-800 transition"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={isSubmittingDb}
              className="w-1/2 bg-indigo-600 hover:bg-indigo-500 disabled:opacity-50 text-white font-semibold py-2.5 rounded-lg transition"
            >
              {isSubmittingDb ? "Registering..." : "Connect"}
            </button>
          </div>
        </form>
      </dialog>

      {/* 2. Manual Backup Trigger Modal */}
      <dialog
        ref={triggerBackupDialogRef}
        closedby="any"
        aria-labelledby="triggerBackupTitle"
        className="backdrop:bg-black/60 backdrop:backdrop-blur-sm bg-zinc-900 border border-zinc-800 p-8 rounded-2xl w-full max-w-md text-zinc-200 outline-none select-none shadow-2xl transition-all duration-300 scale-95 opacity-0 open:scale-100 open:opacity-100 @starting-style:open:scale-95 @starting-style:open:opacity-0"
      >
        <div className="flex justify-between items-center mb-6">
          <h3 id="triggerBackupTitle" className="text-xl font-bold text-white">Trigger Manual Backup</h3>
          <button
            onClick={() => triggerBackupDialogRef.current?.close()}
            className="text-zinc-400 hover:text-white transition"
          >
            <svg className="w-5 h-5" fill="none" viewBox="0 0 24 24" stroke="currentColor">
              <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2.5} d="M6 18L18 6M6 6l12 12" />
            </svg>
          </button>
        </div>

        <form onSubmit={handleTriggerBackup} className="space-y-4 text-sm">
          <div>
            <label className="block text-xs font-semibold text-zinc-400 mb-1.5">Select Target Database</label>
            <select
              value={selectedDbIdForBackup}
              onChange={(e) => setSelectedDbIdForBackup(e.target.value)}
              className="w-full bg-zinc-950 border border-zinc-800 rounded-lg p-2.5 text-zinc-200 focus:outline-none focus:border-indigo-500 transition"
              required
            >
              <option value="">-- Choose database --</option>
              {databases.map((db) => (
                <option key={db.id} value={db.id}>
                  {db.name} ({db.engine} - {db.host})
                </option>
              ))}
            </select>
          </div>

          <div className="pt-4 flex space-x-3">
            <button
              type="button"
              onClick={() => triggerBackupDialogRef.current?.close()}
              className="w-1/2 bg-zinc-850 hover:bg-zinc-800 text-zinc-300 font-semibold py-2.5 rounded-lg border border-zinc-800 transition"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={isSubmittingBackup || !selectedDbIdForBackup}
              className="w-1/2 bg-indigo-600 hover:bg-indigo-500 disabled:opacity-50 text-white font-semibold py-2.5 rounded-lg transition"
            >
              {isSubmittingBackup ? "Triggering..." : "Run Backup Job"}
            </button>
          </div>
        </form>
      </dialog>

      {/* 3. Verification Report Modal */}
      <dialog
        ref={reportDialogRef}
        closedby="any"
        aria-labelledby="reportTitle"
        className="backdrop:bg-black/60 backdrop:backdrop-blur-sm bg-zinc-900 border border-zinc-800 p-8 rounded-2xl w-full max-w-lg text-zinc-200 outline-none select-none shadow-2xl transition-all duration-300 scale-95 opacity-0 open:scale-100 open:opacity-100 @starting-style:open:scale-95 @starting-style:open:opacity-0"
      >
        <div className="flex justify-between items-center mb-6">
          <h3 id="reportTitle" className="text-xl font-bold text-white flex items-center space-x-2">
            <span className="h-2 w-2 rounded-full bg-teal-400" />
            <span>Verification Log Summary</span>
          </h3>
          <button
            onClick={() => reportDialogRef.current?.close()}
            className="text-zinc-400 hover:text-white transition"
          >
            <svg className="w-5 h-5" fill="none" viewBox="0 0 24 24" stroke="currentColor">
              <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2.5} d="M6 18L18 6M6 6l12 12" />
            </svg>
          </button>
        </div>

        {selectedBackup && (
          <div className="space-y-4 text-xs font-mono">
            <div className="bg-zinc-950 p-4 rounded-xl border border-zinc-800/80 text-zinc-300 whitespace-pre-wrap max-h-80 overflow-y-auto leading-5">
              {selectedBackup.verification_report || "No logs generated yet."}
            </div>

            <div className="border-t border-zinc-800/60 pt-4 flex justify-between text-zinc-500 text-[10px] font-semibold uppercase tracking-wider">
              <span>Backup ID: {selectedBackup.id}</span>
              <span>Storage path: {selectedBackup.storage_path?.substring(0, 30)}...</span>
            </div>

            <div className="pt-4 flex justify-end">
              <button
                type="button"
                onClick={() => reportDialogRef.current?.close()}
                className="bg-indigo-600 hover:bg-indigo-500 text-white font-semibold py-2 px-4 rounded-lg transition"
              >
                Done
              </button>
            </div>
          </div>
        )}
      </dialog>
    </div>
  );
}
