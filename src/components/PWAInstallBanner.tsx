import React, { useState } from 'react';
import { Download, Check } from 'lucide-react';
import { usePWAInstall, useOnlineStatus } from '../hooks/usePWAInstall';

interface PWAInstallBannerProps {
  onOpenSettings?: () => void;
}

export const PWAInstallBanner: React.FC<PWAInstallBannerProps> = () => {
  const { isInstallable, isInstalled, isIOS, install } = usePWAInstall();
  const isOnline = useOnlineStatus();
  const [showIOSModal, setShowIOSModal] = useState(false);

  return (
    <div className="flex items-center gap-2.5">
      {!isOnline && (
        <span className="rounded-full bg-[#FAF0E8] border border-[#E5B5A1]/60 px-3 py-1 text-[11px] text-[#7A4B3C] font-mono whitespace-nowrap shrink-0">
          Offline Cache Active
        </span>
      )}

      {isInstalled ? (
        <span className="inline-flex items-center gap-1.5 rounded-full clay-pill-sky px-3 py-1.5 text-xs font-medium whitespace-nowrap shrink-0">
          <Check className="w-3.5 h-3.5" />
          Installed App
        </span>
      ) : isInstallable ? (
        <button
          type="button"
          onClick={install}
          className="inline-flex items-center gap-1.5 rounded-full clay-pill-peach px-3.5 py-2 text-xs font-semibold whitespace-nowrap shrink-0"
        >
          <Download className="w-3.5 h-3.5" />
          Install App
        </button>
      ) : isIOS ? (
        <button
          type="button"
          onClick={() => setShowIOSModal(true)}
          className="inline-flex items-center gap-1.5 rounded-full clay-btn px-3.5 py-2 text-xs font-medium text-[#2E2930] whitespace-nowrap shrink-0"
        >
          <Download className="w-3.5 h-3.5 text-[#5D89B3]" />
          Install on iOS
        </button>
      ) : null}

      {showIOSModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-[#2E2930]/35 p-4">
          <div className="w-full max-w-sm rounded-[28px] clay-surface p-6">
            <h3 className="font-display text-lg font-medium text-[#2E2930]">
              Install Aster Offline
            </h3>
            <p className="mt-2 text-xs leading-relaxed text-[#7E7682]">
              1. Tap the <strong className="text-[#2E2930]">Share</strong> button in your browser toolbar.<br />
              2. Select <strong className="text-[#2E2930]">Add to Home Screen</strong> to launch Aster as a standalone offline app.
            </p>
            <button
              type="button"
              onClick={() => setShowIOSModal(false)}
              className="mt-5 w-full rounded-full clay-pill-peach py-2.5 text-xs font-semibold"
            >
              Got it
            </button>
          </div>
        </div>
      )}
    </div>
  );
};
