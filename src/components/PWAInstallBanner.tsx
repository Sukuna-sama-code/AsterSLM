import React, { useState } from 'react';
import { Download, Check, Terminal } from 'lucide-react';
import { usePWAInstall, useOnlineStatus } from '../hooks/usePWAInstall';

interface PWAInstallBannerProps {
  onOpenDesktopCli: () => void;
}

export const PWAInstallBanner: React.FC<PWAInstallBannerProps> = ({ onOpenDesktopCli }) => {
  const { isInstallable, isInstalled, isIOS, install } = usePWAInstall();
  const isOnline = useOnlineStatus();
  const [showIOSModal, setShowIOSModal] = useState(false);

  return (
    <div className="flex items-center gap-3">
      {!isOnline && (
        <span className="text-xs text-[#e6c48d] font-mono whitespace-nowrap shrink-0">
          Offline Ready · Local Cache Active
        </span>
      )}

      {isInstalled ? (
        <span className="inline-flex items-center gap-1.5 text-xs text-[#b3dec6] whitespace-nowrap shrink-0">
          <Check className="w-3.5 h-3.5" />
          Installed Offline App
        </span>
      ) : isInstallable ? (
        <button
          type="button"
          onClick={install}
          className="inline-flex items-center gap-2 rounded-lg bg-[#b3dec6] px-3.5 py-2 text-xs font-semibold text-[#173124] hover:bg-[#c9edd8] transition-colors whitespace-nowrap shrink-0"
        >
          <Download className="w-3.5 h-3.5" />
          Install Offline App
        </button>
      ) : isIOS ? (
        <button
          type="button"
          onClick={() => setShowIOSModal(true)}
          className="inline-flex items-center gap-2 rounded-lg border border-[#38473f] bg-[#161f1d] px-3.5 py-2 text-xs font-medium text-[#ecf1ec] hover:bg-[#1c2825] transition-colors whitespace-nowrap shrink-0"
        >
          <Download className="w-3.5 h-3.5 text-[#b3dec6]" />
          Install on iOS
        </button>
      ) : (
        <button
          type="button"
          onClick={onOpenDesktopCli}
          className="inline-flex items-center gap-2 rounded-lg bg-[#b3dec6] px-3.5 py-2 text-xs font-semibold text-[#173124] hover:bg-[#c9edd8] transition-colors whitespace-nowrap shrink-0"
        >
          <Terminal className="w-3.5 h-3.5" />
          Run Without Browser
        </button>
      )}

      {showIOSModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 p-4">
          <div className="w-full max-w-sm rounded-xl border border-[#2a3733] bg-[#161f1d] p-6">
            <h3 className="text-base font-semibold text-[#ecf1ec]">Install Aster Offline</h3>
            <p className="mt-2 text-xs leading-relaxed text-[#a2b0a8]">
              1. Tap the <strong>Share</strong> button in your browser toolbar.<br />
              2. Select <strong>Add to Home Screen</strong> to launch Aster as a standalone offline app without browser chrome.
            </p>
            <button
              type="button"
              onClick={() => setShowIOSModal(false)}
              className="mt-4 w-full rounded-lg bg-[#b3dec6] py-2 text-xs font-semibold text-[#173124] hover:bg-[#c9edd8]"
            >
              Got it
            </button>
          </div>
        </div>
      )}
    </div>
  );
};
