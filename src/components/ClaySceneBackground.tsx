import React from 'react';

/**
 * Static, zero-lag (60 FPS) 3D Sculpted Claymorphic Studio Backdrop.
 * Wrapped in React.memo with pointer-events-none and zero JS listeners or animation loops.
 * Features:
 * - Multi-layered 3D bas-relief sculpted waves with real SVG <feDropShadow> cast shadows
 *   and specular #FFFDFB top-edge highlights in Warm Blush (#E8D5CC), Dusty Sky Blue (#ADC1D3),
 *   Soft Terracotta Peach (#E5B5A1), and Creamy Alabaster (#F9F4EF).
 * - Tactile 3D concentric clay medallions & recessed wells with split peach/sky-blue rings
 *   and glossy 3D pearl-white spheres seated in the studio corners/margins.
 */
export const ClaySceneBackground: React.FC = React.memo(() => {
  return (
    <div
      aria-hidden="true"
      className="fixed inset-0 z-0 pointer-events-none overflow-hidden select-none"
      style={{
        background:
          'radial-gradient(circle at 18% 12%, #F3E9E3 0%, #EADCD5 44%, #E3D2C9 80%, #DECAC0 100%)',
      }}
    >
      {/* Tactile 3D Sculpted Concentric Clay Medallions & Recessed Wells in studio margins */}
      {/* Top-Right Studio Medallion: Recessed Clay Well + Split Peach/Sky Ring + Glossy 3D Pearl Sphere */}
      <div
        className="hidden md:block absolute -top-12 -right-12 w-64 h-64 rounded-full"
        style={{
          background: 'linear-gradient(145deg, #DFCEC6 0%, #EFE4DD 100%)',
          boxShadow:
            'inset 10px 10px 22px rgba(154, 128, 128, 0.32), inset -10px -10px 22px rgba(255, 253, 251, 0.88)',
        }}
      >
        {/* Outer Sculpted Split Ring (Dusty Sky Blue + Soft Terracotta Peach) */}
        <div
          className="absolute inset-7 rounded-full"
          style={{
            background:
              'conic-gradient(from 215deg, #E5B5A1 0deg 172deg, #F4D2C2 172deg 185deg, #ADC1D3 185deg 350deg, #C7D8E6 350deg 360deg)',
            boxShadow:
              '8px 12px 22px rgba(154, 128, 128, 0.3), -6px -6px 16px rgba(255, 253, 251, 0.82), inset 0 3px 5px rgba(255, 253, 251, 0.72), inset 0 -4px 8px rgba(145, 118, 114, 0.28)',
          }}
        >
          {/* Inner Recessed Alabaster Bowl */}
          <div
            className="absolute inset-8 rounded-full"
            style={{
              background: 'linear-gradient(145deg, #E6D8D0 0%, #F9F4EF 100%)',
              boxShadow:
                'inset 7px 7px 15px rgba(154, 128, 128, 0.3), inset -6px -6px 14px rgba(255, 253, 251, 0.92)',
            }}
          >
            {/* Glossy 3D Pearl-White Sphere seated in the recessed well */}
            <div
              className="absolute inset-6 rounded-full"
              style={{
                background:
                  'radial-gradient(circle at 32% 32%, #FFFFFF 0%, #F9F4EF 34%, #EAE0D8 65%, #C8B8B0 100%)',
                boxShadow:
                  '9px 13px 22px rgba(140, 116, 116, 0.38), -4px -4px 10px rgba(255, 255, 255, 0.85)',
              }}
            />
          </div>
        </div>
      </div>

      {/* Upper-Left Subtle Recessed Clay Well & Mini Pearl Sphere */}
      <div
        className="hidden xl:block absolute top-14 -left-14 w-36 h-36 rounded-full"
        style={{
          background: 'linear-gradient(145deg, #DFCFC7 0%, #EFE4DE 100%)',
          boxShadow:
            'inset 7px 7px 16px rgba(154, 128, 128, 0.28), inset -7px -7px 16px rgba(255, 253, 251, 0.85)',
        }}
      >
        <div
          className="absolute inset-4 rounded-full"
          style={{
            background: 'linear-gradient(145deg, #F0CBB9 0%, #E5B5A1 100%)',
            boxShadow:
              '5px 7px 14px rgba(167, 130, 118, 0.28), inset 0 2px 4px rgba(255, 253, 251, 0.72)',
          }}
        >
          <div
            className="absolute inset-5 rounded-full"
            style={{
              background:
                'radial-gradient(circle at 32% 32%, #FFFFFF 0%, #F7F1EB 36%, #EAE0D8 65%, #C8B8B0 100%)',
              boxShadow: '6px 8px 14px rgba(145, 118, 115, 0.34)',
            }}
          />
        </div>
      </div>

      {/* Mid-Right Sculpted Concentric Clay Ring & Pearl Accent */}
      <div
        className="hidden lg:block absolute top-[44%] -right-10 w-44 h-44 rounded-full"
        style={{
          background: 'linear-gradient(145deg, #E2D2C9 0%, #F2E8E2 100%)',
          boxShadow:
            'inset 8px 8px 16px rgba(154, 128, 128, 0.26), inset -8px -8px 16px rgba(255, 253, 251, 0.86)',
        }}
      >
        <div
          className="absolute inset-5 rounded-full"
          style={{
            background:
              'conic-gradient(from 135deg, #ADC1D3 0deg 210deg, #E5B5A1 210deg 360deg)',
            boxShadow:
              '6px 9px 18px rgba(145, 124, 124, 0.26), inset 0 2px 4px rgba(255, 253, 251, 0.78)',
          }}
        >
          <div
            className="absolute inset-6 rounded-full"
            style={{
              background:
                'radial-gradient(circle at 32% 32%, #FFFFFF 0%, #F8F2EC 38%, #EAE0D8 65%, #C8B8B0 100%)',
              boxShadow: '7px 10px 18px rgba(142, 118, 118, 0.35)',
            }}
          />
        </div>
      </div>

      {/* Lower-Left Sculpted Concentric Clay Medallion resting near the wave horizon */}
      <div
        className="hidden sm:block absolute bottom-10 left-8 w-40 h-40 rounded-full opacity-95"
        style={{
          background: 'linear-gradient(145deg, #DFCEC6 0%, #F3E9E3 100%)',
          boxShadow:
            'inset 8px 8px 16px rgba(154, 128, 128, 0.28), inset -8px -8px 16px rgba(255, 253, 251, 0.88)',
        }}
      >
        <div
          className="absolute inset-4 rounded-full"
          style={{
            background:
              'conic-gradient(from 35deg, #E5B5A1 0deg 145deg, #ADC1D3 145deg 305deg, #F4EFEA 305deg 360deg)',
            boxShadow:
              '6px 10px 18px rgba(150, 124, 122, 0.28), -4px -4px 12px rgba(255, 253, 251, 0.78), inset 0 2px 3px rgba(255, 253, 251, 0.72)',
          }}
        >
          <div
            className="absolute inset-6 rounded-full"
            style={{
              background: 'linear-gradient(145deg, #E7D9D1 0%, #F9F4EF 100%)',
              boxShadow:
                'inset 5px 5px 10px rgba(154, 128, 128, 0.26), inset -4px -4px 10px rgba(255, 253, 251, 0.9)',
            }}
          >
            <div
              className="absolute inset-3.5 rounded-full"
              style={{
                background:
                  'radial-gradient(circle at 32% 32%, #FFFFFF 0%, #F8F3ED 34%, #EAE0D8 65%, #C8B8B0 100%)',
                boxShadow: '6px 8px 14px rgba(140, 116, 116, 0.36)',
              }}
            />
          </div>
        </div>
      </div>

      {/* Multi-Layered 3D Bas-Relief Sculpted Clay Waves with SVG <feDropShadow> Lighting */}
      <svg
        viewBox="0 0 1440 900"
        preserveAspectRatio="none"
        className="w-full h-full block relative"
      >
        <defs>
          {/* Real 3D bas-relief cast shadow filters (static SVG render, zero animation overhead) */}
          <filter id="clayReliefShadowSoft" x="-10%" y="-20%" width="120%" height="145%">
            <feDropShadow
              dx="0"
              dy="-10"
              stdDeviation="11"
              floodColor="#8E7270"
              floodOpacity="0.22"
            />
          </filter>

          <filter id="clayReliefShadowDeep" x="-10%" y="-22%" width="120%" height="150%">
            <feDropShadow
              dx="0"
              dy="-13"
              stdDeviation="14"
              floodColor="#7C6264"
              floodOpacity="0.28"
            />
          </filter>

          <filter id="claySphereShadow" x="-30%" y="-30%" width="180%" height="180%">
            <feDropShadow
              dx="6"
              dy="10"
              stdDeviation="7"
              floodColor="#7E6565"
              floodOpacity="0.34"
            />
          </filter>

          {/* Layer 1: Warm Blush sculpted clay sheet (#E8D5CC) */}
          <linearGradient id="basReliefBlush" x1="0%" y1="0%" x2="100%" y2="100%">
            <stop offset="0%" stopColor="#F2E4DC" />
            <stop offset="48%" stopColor="#E8D5CC" />
            <stop offset="100%" stopColor="#DBC4B9" />
          </linearGradient>

          {/* Layer 2: Dusty Sky Blue 3D sculpted clay wave (#ADC1D3) */}
          <linearGradient id="basReliefSky" x1="0%" y1="0%" x2="95%" y2="100%">
            <stop offset="0%" stopColor="#C7D7E5" />
            <stop offset="42%" stopColor="#ADC1D3" />
            <stop offset="100%" stopColor="#8DA8C1" />
          </linearGradient>

          {/* Layer 3: Soft Terracotta Peach 3D sculpted clay wave (#E5B5A1) */}
          <linearGradient id="basReliefPeach" x1="5%" y1="0%" x2="95%" y2="100%">
            <stop offset="0%" stopColor="#F3CEBC" />
            <stop offset="48%" stopColor="#E5B5A1" />
            <stop offset="100%" stopColor="#D39C86" />
          </linearGradient>

          {/* Layer 4: Creamy Alabaster foreground bas-relief sheet (#F9F4EF) */}
          <linearGradient id="basReliefCream" x1="0%" y1="0%" x2="0%" y2="100%">
            <stop offset="0%" stopColor="#FFFDFB" />
            <stop offset="38%" stopColor="#F9F4EF" />
            <stop offset="100%" stopColor="#ECE1D9" />
          </linearGradient>

          {/* Specular pearl-white clay ridge highlight */}
          <linearGradient id="specularRidge" x1="0%" y1="0%" x2="100%" y2="0%">
            <stop offset="0%" stopColor="#FFFDFB" stopOpacity="0.92" />
            <stop offset="50%" stopColor="#FFFFFF" stopOpacity="0.68" />
            <stop offset="100%" stopColor="#FFFDFB" stopOpacity="0.92" />
          </linearGradient>

          {/* Subtle underside lip shadow just below each specular crest */}
          <linearGradient id="crestLipShade" x1="0%" y1="0%" x2="100%" y2="0%">
            <stop offset="0%" stopColor="#9A7E7B" stopOpacity="0.14" />
            <stop offset="50%" stopColor="#8E7270" stopOpacity="0.08" />
            <stop offset="100%" stopColor="#9A7E7B" stopOpacity="0.14" />
          </linearGradient>

          {/* Glossy 3D pearl-white sphere radial gradient */}
          <radialGradient id="pearlSphereGrad" cx="32%" cy="32%" r="68%">
            <stop offset="0%" stopColor="#FFFFFF" />
            <stop offset="36%" stopColor="#F8F3ED" />
            <stop offset="65%" stopColor="#EAE0D8" />
            <stop offset="100%" stopColor="#C8B8B0" />
          </radialGradient>

          {/* Recessed clay pocket gradient for the lower-right horizon sphere */}
          <radialGradient id="clayPocketGrad" cx="62%" cy="62%" r="65%">
            <stop offset="0%" stopColor="#F5ECE6" />
            <stop offset="68%" stopColor="#E1D1C8" />
            <stop offset="100%" stopColor="#C8B4AB" />
          </radialGradient>
        </defs>

        {/* Sheet 1: Warm Blush (#E8D5CC) high sculpted terrace */}
        <g filter="url(#clayReliefShadowSoft)">
          <path
            d="M-20,518 C210,456 410,564 690,504 C965,444 1205,408 1460,478 L1460,920 L-20,920 Z"
            fill="url(#basReliefBlush)"
          />
          <path
            d="M-20,518 C210,456 410,564 690,504 C965,444 1205,408 1460,478"
            fill="none"
            stroke="url(#specularRidge)"
            strokeWidth="3.5"
          />
          <path
            d="M-20,522 C210,460 410,568 690,508 C965,448 1205,412 1460,482"
            fill="none"
            stroke="url(#crestLipShade)"
            strokeWidth="2"
          />
        </g>

        {/* Sheet 2: Dusty Sky Blue (#ADC1D3) thick 3D clay wave */}
        <g filter="url(#clayReliefShadowDeep)">
          <path
            d="M-20,618 C230,544 455,668 745,596 C1020,528 1225,512 1460,578 L1460,920 L-20,920 Z"
            fill="url(#basReliefSky)"
          />
          <path
            d="M-20,618 C230,544 455,668 745,596 C1020,528 1225,512 1460,578"
            fill="none"
            stroke="url(#specularRidge)"
            strokeWidth="4"
          />
          <path
            d="M-20,623 C230,549 455,673 745,601 C1020,533 1225,517 1460,583"
            fill="none"
            stroke="#7B98B4"
            strokeOpacity="0.22"
            strokeWidth="2.5"
          />
        </g>

        {/* Sheet 3: Soft Terracotta Peach (#E5B5A1) sculpted bas-relief wave */}
        <g filter="url(#clayReliefShadowDeep)">
          <path
            d="M-20,718 C275,650 510,762 815,694 C1085,634 1265,622 1460,686 L1460,920 L-20,920 Z"
            fill="url(#basReliefPeach)"
          />
          <path
            d="M-20,718 C275,650 510,762 815,694 C1085,634 1265,622 1460,686"
            fill="none"
            stroke="url(#specularRidge)"
            strokeWidth="4"
          />
          <path
            d="M-20,723 C275,655 510,767 815,699 C1085,639 1265,627 1460,691"
            fill="none"
            stroke="#B67D66"
            strokeOpacity="0.2"
            strokeWidth="2.5"
          />
        </g>

        {/* Sheet 4: Creamy Alabaster (#F9F4EF) foreground sculpted clay sheet */}
        <g filter="url(#clayReliefShadowDeep)">
          <path
            d="M-20,806 C305,752 575,846 895,786 C1145,738 1315,758 1460,802 L1460,920 L-20,920 Z"
            fill="url(#basReliefCream)"
          />
          <path
            d="M-20,806 C305,752 575,846 895,786 C1145,738 1315,758 1460,802"
            fill="none"
            stroke="#FFFDFB"
            strokeWidth="4.5"
          />
        </g>

        {/* Sculpted Horizon Recessed Nest + 3D Pearl-White Sphere on bottom-right clay wave */}
        <g>
          <circle cx="1312" cy="792" r="46" fill="url(#clayPocketGrad)" opacity="0.92" />
          <circle
            cx="1312"
            cy="792"
            r="46"
            fill="none"
            stroke="#FFFDFB"
            strokeOpacity="0.72"
            strokeWidth="2"
          />
          <circle
            cx="1312"
            cy="792"
            r="26"
            fill="url(#pearlSphereGrad)"
            filter="url(#claySphereShadow)"
          />
        </g>
      </svg>
    </div>
  );
});

ClaySceneBackground.displayName = 'ClaySceneBackground';
