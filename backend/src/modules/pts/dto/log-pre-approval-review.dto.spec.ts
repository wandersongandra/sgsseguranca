import 'reflect-metadata';
import { BadRequestException } from '@nestjs/common';
import { createGlobalValidationPipe } from '../../../shared/http/request-pipeline';
import { LogPreApprovalReviewDto } from './log-pre-approval-review.dto';

describe('LogPreApprovalReviewDto', () => {
  const pipe = createGlobalValidationPipe();

  it('aceita stage e checklist sem campos computados pelo cliente', async () => {
    const validated = (await pipe.transform(
      {
        stage: 'approval_requested',
        checklist: {
          reviewedReadiness: true,
          reviewedWorkers: true,
          confirmedRelease: true,
        },
      },
      { type: 'body', metatype: LogPreApprovalReviewDto },
    )) as LogPreApprovalReviewDto;

    expect(validated).toEqual({
      stage: 'approval_requested',
      checklist: {
        reviewedReadiness: true,
        reviewedWorkers: true,
        confirmedRelease: true,
      },
    });
  });

  it('rejeita campos computados enviados pelo cliente via forbidNonWhitelisted', async () => {
    await expect(
      pipe.transform(
        {
          stage: 'preview',
          readyForRelease: true,
          blockers: [],
          workerStatuses: [],
        },
        { type: 'body', metatype: LogPreApprovalReviewDto },
      ),
    ).rejects.toThrow(BadRequestException);
  });
});
