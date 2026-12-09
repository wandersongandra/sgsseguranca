import { fireEvent, render, screen } from '@testing-library/react';
import { PhotoCard } from './PhotoCard';
import type { PhotographicReportImage } from '@/services/photographicReportsService';

jest.mock('next/image', () => ({
  __esModule: true,
  default: ({ alt, src }: { alt: string; src: string }) => (
    <div role="img" aria-label={alt} data-src={src} />
  ),
}));

const image = {
  id: 'image-1',
  report_id: 'report-1',
  report_day_id: null,
  image_url: '/photo.jpg',
  download_url: null,
  image_order: 7,
  manual_caption: null,
  ai_title: null,
  ai_description: null,
  ai_positive_points: null,
  ai_technical_assessment: null,
  ai_condition_classification: null,
  ai_recommendations: null,
  photo_conditions: null,
  is_nonconformity: true,
  recommended_action: 'Ajustar isolamento',
  action_deadline: null,
  action_responsible: null,
  original_name: null,
  mime_type: null,
  file_size_bytes: null,
  hash_sha256: null,
  captured_at: null,
  latitude: null,
  longitude: null,
  accuracy_m: null,
  exif_datetime: null,
  integrity_flags: null,
  created_at: '2026-07-15T08:00:00.000Z',
  updated_at: '2026-07-15T08:00:00.000Z',
} as PhotographicReportImage;

describe('PhotoCard deletion confirmation', () => {
  it('asks for confirmation before deleting photo evidence', () => {
    const onDelete = jest.fn();

    render(
      <PhotoCard
        image={image}
        sortedDays={[]}
        canManage
        canUseAi={false}
        savingImageId={null}
        onSave={jest.fn()}
        onAnalyze={jest.fn()}
        onDelete={onDelete}
      />,
    );

    fireEvent.click(screen.getByRole('button', { name: 'Excluir foto 07' }));

    expect(screen.getByRole('dialog', { name: 'Excluir foto 07' })).toBeInTheDocument();
    expect(
      screen.getByText(/Se houver análise de IA ou não conformidade vinculada/),
    ).toBeInTheDocument();
    expect(onDelete).not.toHaveBeenCalled();

    fireEvent.click(screen.getByRole('button', { name: 'Cancelar' }));
    expect(onDelete).not.toHaveBeenCalled();

    fireEvent.click(screen.getByRole('button', { name: 'Excluir foto 07' }));
    fireEvent.click(screen.getByRole('button', { name: 'Excluir foto' }));

    expect(onDelete).toHaveBeenCalledTimes(1);
    expect(onDelete).toHaveBeenCalledWith('image-1');
  });
});

describe('PhotoCard evidence indicators', () => {
  const renderCard = (overrides: Partial<PhotographicReportImage>) =>
    render(
      <PhotoCard
        image={{ ...image, ...overrides } as PhotographicReportImage}
        sortedDays={[]}
        canManage
        canUseAi={false}
        savingImageId={null}
        onSave={jest.fn()}
        onAnalyze={jest.fn()}
        onDelete={jest.fn()}
      />,
    );

  it('shows integrity and geolocation for a photo that has both', () => {
    renderCard({ hash_sha256: 'a'.repeat(64), latitude: -18.85, longitude: -41.95 });

    expect(screen.getByText('Integridade verificada')).toBeInTheDocument();
    expect(screen.getByText('Geolocalização capturada')).toBeInTheDocument();
    expect(screen.queryByText('Sem geolocalização')).not.toBeInTheDocument();
  });

  it('keeps coordinate zero as captured geolocation', () => {
    renderCard({ latitude: 0, longitude: 0 });

    expect(screen.getByText('Geolocalização capturada')).toBeInTheDocument();
    expect(screen.queryByText('Sem geolocalização')).not.toBeInTheDocument();
  });

  it('states explicitly when the photo was uploaded without geolocation', () => {
    renderCard({ hash_sha256: null, latitude: null, longitude: null });

    expect(screen.getByText('Sem geolocalização')).toBeInTheDocument();
    expect(screen.queryByText('Geolocalização capturada')).not.toBeInTheDocument();
    expect(screen.queryByText('Integridade verificada')).not.toBeInTheDocument();
  });
});
