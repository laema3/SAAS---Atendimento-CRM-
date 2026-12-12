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
  const proxyUrl =
    whatsappConnected && (cleanPhone || cleanJid)
      ? `/api/whatsapp/avatar?companyId=${encodeURIComponent(
          companyId || 'laema'
        )}&phone=${encodeURIComponent(cleanPhone)}&jid=${encodeURIComponent(cleanJid)}`
      : '';

  const candidateSrc =
    proxyUrl ||
    (avatarUrl && avatarUrl.startsWith('data:image/') ? avatarUrl : '') ||
    (avatarUrl && /^https?:\/\//i.test(avatarUrl) ? avatarUrl : '');

  const [imgLoaded, setImgLoaded] = useState(false);
  const [imgFailed, setImgFailed] = useState(false);

  useEffect(() => {
    setImgLoaded(false);
    setImgFailed(false);
  }, [candidateSrc]);

  const hasReadableName =
    Boolean(name) &&
    !name.startsWith('+') &&
    !/^\d+$/.test(name.replace(/\D/g, ''));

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
              setImgFailed(true);
            }
          }}
          onError={() => {
            setImgLoaded(false);
            setImgFailed(true);
          }}
          className={`absolute inset-0 w-full h-full object-cover rounded-full transition-opacity duration-200 ${
            imgLoaded ? 'opacity-100' : 'opacity-0'
          }`}
        />
      )}
    </div>
  );
};
