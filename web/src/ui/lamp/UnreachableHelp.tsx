/** "What can I do?" for a lamp that does not answer: three steps with pictures (docs/LOOK.md "The lamp panel"). */
import { Clock, Power, Search } from 'lucide-react';
import { navigate } from '../context';
import { PageHead } from './PageHead';

const STEPS = [
  [Power, 'Turn the wall switch on.'],
  [Clock, 'Wait one minute.'],
  [Search, 'Still nothing? Look in Switches and sensors.'],
] as const;

export function UnreachableHelp({ name, onBack }: { name: string; onBack: () => void }) {
  return (
    <>
      <PageHead title="What can I do?" name={name} onBack={onBack} />
      <ol className="help-steps">
        {STEPS.map(([Sign, words], i) => (
          <li key={words}>
            <span className="help-number num" aria-hidden="true">{i + 1}</span>
            <Sign size={28} aria-hidden="true" />
            <span>{words}</span>
          </li>
        ))}
      </ol>
      <button type="button" className="btn" onClick={() => navigate('/settings/devices')}>Switches and sensors</button>
    </>
  );
}
