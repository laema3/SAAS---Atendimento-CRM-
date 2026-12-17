import React, { useEffect, useState } from 'react';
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

  // Reset state whenever the identity or connection status transitions back to connected
  useEffect(() => {
    setRetryCount(0);
    setUseDirectFallback(false);
    setImgLoaded(false);
    setImgFailed(false);
  }, [baseProxyUrl, directFallbackUrl, whatsappConnected]);

  // Staggered auto-retry when WhatsApp is reconnecting or right after a deploy/update
  useEffect(() => {
    if (!imgFailed || !baseProxyUrl || retryCount >= 2) return;
    const delayMs = retryCount === 0 ? 4500 : 12000;
    const timer = window.setTimeout(() => {
      setUseDirectFallback(false);
      setImgFailed(false);
      setImgLoaded(false);
      setRetryCount((prev) => prev + 1);
    }, delayMs);
    return () => window.clearTimeout(timer);
  }, [imgFailed, baseProxyUrl, retryCount]);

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
          src={candidateSrc}
          alt={name || 'Contato'}
          loading="lazy"
          referrerPolicy="no-referrer"
          onLoad={(e) => {
            if (e.currentTarget.naturalWidth > 0) {
              setImgLoaded(true);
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
