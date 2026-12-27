import { useState } from 'react';
import { getInitials, isSafeHttpUrl } from '../lib/utils';

interface AvatarProps {
  name: string;
  photoURL?: string;
  size?: 'sm' | 'md' | 'lg' | 'xl';
  presence?: 'online' | 'offline';
}

const SIZE_CLASSES: Record<NonNullable<AvatarProps['size']>, string> = {
  sm: 'w-7 h-7 text-[11px]',
  md: 'w-9 h-9 text-xs',
  lg: 'w-11 h-11 text-sm',
  xl: 'w-16 h-16 text-lg',
};

const DOT_CLASSES: Record<NonNullable<AvatarProps['size']>, string> = {
  sm: 'w-2 h-2 right-0 bottom-0',
  md: 'w-2.5 h-2.5 right-0 bottom-0',
  lg: 'w-3 h-3 right-0 bottom-0',
  xl: 'w-3.5 h-3.5 right-0.5 bottom-0.5',
};

export function Avatar({ name, photoURL, size = 'md', presence }: AvatarProps) {
  const [imgFailed, setImgFailed] = useState(false);
  const validUrl = !imgFailed && isSafeHttpUrl(photoURL);

  return (
    <div className="relative inline-flex shrink-0">
      {validUrl ? (
        <img
          src={photoURL}
          alt={name}
          referrerPolicy="no-referrer"
          onError={() => setImgFailed(true)}
          className={`${SIZE_CLASSES[size]} rounded-full object-cover border border-slate-200 bg-slate-100`}
        />
      ) : (
        <div
          aria-label={name}
          className={`${SIZE_CLASSES[size]} rounded-full bg-slate-100 border border-slate-200 text-slate-700 font-medium flex items-center justify-center select-none`}
        >
          {getInitials(name)}
        </div>
      )}
      {presence && (
        <span
          title={presence === 'online' ? 'Online' : 'Offline'}
          className={`${DOT_CLASSES[size]} absolute rounded-full border-2 border-white ${
            presence === 'online' ? 'bg-emerald-600' : 'bg-slate-300'
          }`}
        />
      )}
    </div>
  );
}
