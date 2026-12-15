import { useAttention } from '../attention/AttentionTracker';
import CornerIcon from './CornerIcon';

// Whether you are looking at the screen, stacked above the speech icon. Shown
// only while the camera can tell.
export default function AttentionIcon() {
  const attention = useAttention(state => state.status);
  if (attention !== 'looking' && attention !== 'away') return null;
  const looking = attention === 'looking';
  return (
    <CornerIcon slot={1} className={`attention-status ${attention}`} title={looking ? 'Eyes on' : 'Looking away'}
      detail={looking ? 'You are looking at the screen.' : 'You are looking away. Marbles may end an idle voice turn sooner.'}>
      <path d="M2 12s3.6-6.5 10-6.5S22 12 22 12s-3.6 6.5-10 6.5S2 12 2 12Z" /><circle cx="12" cy="12" r="2.6" />
    </CornerIcon>
  );
}
