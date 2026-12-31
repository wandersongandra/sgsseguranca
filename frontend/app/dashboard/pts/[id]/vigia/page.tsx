'use client';

import { useParams } from 'next/navigation';
import { PetVigiaConsole } from '../../components/PetVigiaConsole';

export default function PetVigiaPage() {
  const params = useParams();
  const id = String(params?.id || '');

  return (
    <div className="py-4 sm:py-6">
      <PetVigiaConsole ptId={id} />
    </div>
  );
}
