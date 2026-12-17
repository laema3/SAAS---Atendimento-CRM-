import React, { useEffect, useRef, useState } from 'react';
import { User } from 'lucide-react';
import { getInitials } from '../utils/crmHelpers';

const CONTACT_AVATAR_COLORS = [
  '#059669',
  '#B45309',
  '#2563EB',
  '#7C3AED',
  '#065F46',
  '#9D174D',
];

export function getContactAvatarBgColor(name: string): string {
  const key = (name || '').trim().toLowerCase();
  const preset: Record<string, string> = {
    'marcos pereira': '#059669',
    'padaria pão dourado': '#B45309',
    'ana ribeiro': '#2563EB',
    'roberto alves': '#7C3AED',
    'cond. jardim das flores': '#065F46',
    'luiza martins': '#9D174D',
  };
  if (preset[key]) return preset[key];
  let sum = 0;
  for (let i = 0; i < key.length; i++) sum += key.charCodeAt(i);
  return CONTACT_AVATAR_COLORS[sum % CONTACT_AVATAR_COLORS.length];
}

const RETRY_DELAYS_MS = [3000, 6000, 12000, 20000, 35000, 60000];

interface ContactAvatarProps {
  companyId: string;
  connectionId?: string;
  name: string;
  phone?: string;
  jid?: string;
  avatarUrl?: string;
  whatsappConnected?: boolean;
  sizeClass?: string;
  textSizeClass?: string;
  className?: string;
}

export const ContactAvatar: React.FC<ContactAvatarProps> = ({
  companyId,
  connectionId,
  name,
  phone,
  jid,
  avatarUrl,
  whatsappConnected = true,
  sizeClass = 'w-10 h-10',
  textSizeClass = 'text-xs',
  className = '',
}) => {
  const cleanPhone = (phone || '').trim();
  const cleanJid = (jid || '').trim();
  const cleanConnId = (connectionId || '').trim();

  const imgRef = useRef<HTMLImageElement | null>(null);
  const prevConnectedRef = useRef<boolean>(whatsappConnected);
  const prevBaseUrlRef = useRef<string>('');

  const [retryCount, setRetryCount] = useState(0);
  const [useDirectFallback, setUseDirectFallback] = useState(false);
  const [imgLoaded, setImgLoaded] = useState(false);
  const [imgFailed, setImgFailed] = useState(false);

  const baseProxyUrl =
    cleanPhone || cleanJid
      ? `/api/whatsapp/avatar?companyId=${encodeURIComponent(
          companyId || 'laema'
        )}${
          cleanConnId && cleanConnId !== 'default'
            ? `&connectionId=${encodeURIComponent(cleanConnId)}`
            : ''
        }&phone=${encodeURIComponent(cleanPhone)}&jid=${encodeURIComponent(cleanJid)}`
      : '';

  const directFallbackUrl =
    (avatarUrl && avatarUrl.startsWith('data:image/') ? avatarUrl : '') ||
    (avatarUrl && /^https?:\/\//i.test(avatarUrl) ? avatarUrl : '');

  const proxyUrlWithRetry = baseProxyUrl
    ? retryCount > 0
      ? `${baseProxyUrl}&_r=${retryCount}`
      : baseProxyUrl
    : '';

  const candidateSrc =
    !useDirectFallback && proxyUrlWithRetry
      ? proxyUrlWithRetry
      : directFallbackUrl;

  // Reset image state ONLY when the contact identity (baseProxyUrl) actually changes.
  // Never wipe imgLoaded back to false for the same contact/src (browser won't re-fire onLoad!).
  useEffect(() => {
    if (prevBaseUrlRef.current === baseProxyUrl) return;
    prevBaseUrlRef.current = baseProxyUrl;
    setRetryCount(0);
    setUseDirectFallback(false);
    setImgLoaded(false);
    setImgFailed(false);
  }, [baseProxyUrl]);

  // If WhatsApp transitions to connected while this avatar hasn't loaded yet, trigger a fresh retry
  useEffect(() => {
    const wasConnected = prevConnectedRef.current;
    prevConnectedRef.current = whatsappConnected;
    if (!wasConnected && whatsappConnected && !imgLoaded && baseProxyUrl) {
      setUseDirectFallback(false);
      setImgFailed(false);
      setRetryCount((prev) => prev + 1);
    }
  }, [whatsappConnected, imgLoaded, baseProxyUrl]);

  // Catch already-cached images where the browser completes loading synchronously
  useEffect(() => {
    const el = imgRef.current;
    if (el && el.complete && el.naturalWidth > 0 && !imgLoaded) {
      setImgLoaded(true);
      setImgFailed(false);
    }
  }, [candidateSrc, imgLoaded]);

  // Staggered auto-retry while server/WhatsApp is reconnecting after an update or cold start
  useEffect(() => {
    if (!imgFailed || imgLoaded || !baseProxyUrl) return;
    if (retryCount >= RETRY_DELAYS_MS.length) return;
    const delayMs = RETRY_DELAYS_MS[retryCount] ?? 30000;
    const timer = window.setTimeout(() => {
      setUseDirectFallback(false);
      setImgFailed(false);
      setRetryCount((prev) => prev + 1);
    }, delayMs);
    return () => window.clearTimeout(timer);
  }, [imgFailed, imgLoaded, baseProxyUrl, retryCount]);

  const handleImageError = () => {
    setImgLoaded(false);
    if (!useDirectFallback && directFallbackUrl) {
      setUseDirectFallback(true);
      return;
    }
    setImgFailed(true);
  };

  const hasReadableName = Boolean(name && name.trim());

  return (
    <div
      className={`relative ${sizeClass} rounded-full font-bold ${textSizeClass} flex items-center justify-center text-white shrink-0 shadow-2xs overflow-hidden select-none ${className}`}
      style={{
        backgroundColor: imgLoaded ? 'transparent' : getContactAvatarBgColor(name),
      }}
    >
      {!imgLoaded &&
        (hasReadableName ? (
          <span>{getInitials(name)}</span>
        ) : (
          <User className="w-4 h-4 text-white" />
        ))}
      {candidateSrc && !imgFailed && (
        <img
          ref={imgRef}
          src={candidateSrc}
          alt={name || 'Contato'}
          loading="lazy"
          referrerPolicy="no-referrer"
          onLoad={(e) => {
            if (e.currentTarget.naturalWidth > 0) {
              setImgLoaded(true);
              setImgFailed(false);
            } else {
              handleImageError();
            }
          }}
          onError={handleImageError}
          className={`absolute inset-0 w-full h-full object-cover rounded-full transition-opacity duration-200 ${
            imgLoaded ? 'opacity-100' : 'opacity-0'
          }`}
        />
      )}
    </div>
  );
};
