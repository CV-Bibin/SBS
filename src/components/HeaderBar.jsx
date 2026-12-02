import React from 'react';
import { FolderOpen, Upload, LogIn, LogOut, History, LayoutGrid } from 'lucide-react';

export default function HeaderBar({
  activeTab,
  onChangeTab,
  isWatching,
  folderName,
  watchError,
  statusMsg,
  user,
  onConnectFolder,
  onStopWatching,
  onFileUpload,
  onLogin,
  onLogout,
  historyCount = 0,
}) {
  return (
    <header className="sticky top-0 z-30 bg-white border-b border-gray-200 shadow-xs px-6 py-3">
      <div className="max-w-7xl mx-auto flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-2.5">
          <span className="font-bold text-lg tracking-tight text-gray-900 mr-1">
            SBS Self-Rater{' '}
            <span className="text-xs font-medium text-blue-600 bg-blue-50 px-2 py-0.5 rounded">
              v2.2.3
            </span>
          </span>

          {/* Dedicated Section Switcher */}
          <nav className="inline-flex items-center bg-gray-100 p-0.5 rounded-md border border-gray-200">
            <button
              type="button"
              onClick={() => onChangeTab('workbench')}
              className={`flex items-center gap-1.5 text-xs font-semibold px-3 py-1.5 rounded cursor-pointer transition ${
                activeTab === 'workbench'
                  ? 'bg-white text-blue-700 shadow-2xs'
                  : 'text-gray-600 hover:text-gray-900'
              }`}
            >
              <LayoutGrid className="w-3.5 h-3.5" />
              Workbench
            </button>
            <button
              type="button"
              onClick={() => onChangeTab('history')}
              className={`flex items-center gap-1.5 text-xs font-semibold px-3 py-1.5 rounded cursor-pointer transition ${
                activeTab === 'history'
                  ? 'bg-white text-blue-700 shadow-2xs'
                  : 'text-gray-600 hover:text-gray-900'
              }`}
            >
              <History className="w-3.5 h-3.5" />
              Task History{historyCount > 0 ? ` (${historyCount})` : ''}
            </button>
          </nav>

          {!isWatching ? (
            <button
              type="button"
              onClick={onConnectFolder}
              className="flex items-center gap-1.5 bg-blue-600 hover:bg-blue-700 text-white text-sm font-medium px-3 py-1.5 rounded-md cursor-pointer"
            >
              <FolderOpen className="w-4 h-4" />
              Watch Save Folder
            </button>
          ) : (
            <button
              type="button"
              onClick={onStopWatching}
              className="flex items-center gap-1.5 bg-emerald-600 hover:bg-emerald-700 text-white text-sm font-medium px-3 py-1.5 rounded-md cursor-pointer"
            >
              <span className="w-2 h-2 rounded-full bg-white animate-pulse" />
              Watching: {folderName}
            </button>
          )}

          <label className="flex items-center gap-1.5 bg-gray-100 hover:bg-gray-200 text-gray-800 border border-gray-300 text-sm font-medium px-3 py-1.5 rounded-md cursor-pointer">
            <Upload className="w-4 h-4" />
            Browse .mhtml
            <input
              type="file"
              accept=".mhtml,.mht"
              onChange={onFileUpload}
              className="hidden"
            />
          </label>
        </div>

        <div className="flex items-center gap-3 text-sm">
          {statusMsg && (
            <span className="text-xs font-medium text-gray-600 bg-gray-100 px-2.5 py-1 rounded">
              {statusMsg}
            </span>
          )}
          {user ? (
            <div className="flex items-center gap-2">
              <span className="text-xs text-gray-500">{user.email}</span>
              <button
                type="button"
                onClick={onLogout}
                className="text-gray-600 hover:text-gray-900 p-1.5 rounded border border-gray-200 cursor-pointer"
                title="Sign out"
              >
                <LogOut className="w-4 h-4" />
              </button>
            </div>
          ) : (
            <button
              type="button"
              onClick={onLogin}
              className="flex items-center gap-1.5 border border-gray-300 hover:bg-gray-50 px-3 py-1.5 rounded-md text-xs font-medium cursor-pointer"
            >
              <LogIn className="w-3.5 h-3.5" />
              Sign in (Sync Cache)
            </button>
          )}
        </div>
      </div>
      {watchError && (
        <p className="max-w-7xl mx-auto text-xs text-red-600 mt-1">{watchError}</p>
      )}
    </header>
  );
}