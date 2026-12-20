[... earlier output omitted: 3107 lines, 99460 characters dropped from the start ...]
        {
          recipientHash,
          errorMessage: error instanceof Error ? error.message : 'unknown',
        },
      );
      this.rethrowHttpAware(
        error,
        'Falha ao enviar checklist com PDF oficial por e-mail.',
      );
    }
  }

  private buildChecklistPublicValidationUrl(
    code: string,
    token: string | null,
  ): string {
    const baseUrl =
      process.env.NEXT_PUBLIC_APP_URL?.trim() ||
      process.env.PUBLIC_APP_URL?.trim() ||
      'https://app.sgsseguranca.com.br';
    const url = new URL(`/validar/${encodeURIComponent(code)}`, baseUrl);
    if (token?.trim()) url.searchParams.set('token', token.trim());
    return url.toString();
  }

  private normalizeChecklistPdfStatus(status: unknown): string {
    if (
      status === true ||
      status === 'ok' ||
      status === 'sim' ||
      status === 'conforme'
    ) {
      return 'Conforme';
    }
    if (status === false || status === 'nok' || status === 'nao') {
      return 'Não Conforme';
    }
    if (status === 'na') return 'N/A';
    return typeof status === 'string' && status.trim() ? status : 'N/A';
  }

  private formatChecklistPdfResponseType(value?: string): string {
    switch (value) {
      case 'sim_nao':
        return 'Sim / Não';
      case 'sim_nao_na':
        return 'Sim / Não / N/A';
      case 'conforme':
        return 'Conforme';
      case 'texto':
        return 'Texto';
      case 'foto':
        return 'Foto';
      default:
        return cleanWinAnsi(value?.replace(/_/g, ' ') ?? 'Sim / Não');
    }
  }

  private async resolveChecklistCompanyLogo(
    checklist: Checklist,
  ): Promise<{ logoBase64: string | null; logoFormat: 'PNG' | 'JPEG' }> {
    const logoKey = checklist.company?.logo_storage_key;
    if (logoKey) {
      try {
        const buf = await this.documentStorageService.downloadFileBuffer(
          this.documentStorageService.referenceForExistingObject(
            logoKey,
            { resourceType: 'company', resourceId: checklist.company_id },
            'p1-document-storage-downloadFileBuffer',
          ),
        );
        return {
          logoBase64: buf.toString('base64'),
          logoFormat: checklist.company?.logo_content_type?.includes('png')
            ? 'PNG'
            : 'JPEG',
        };
      } catch {
        // logo inacessível — tenta fallback inline ou texto
      }
    }
    const inline = extractInlineLogoDataUrl(checklist.company?.logo_url);
    return {
      logoBase64: inline?.base64 ?? null,
      logoFormat: inline?.format ?? 'PNG',
    };
  }

  async generatePdf(checklist: Checklist): Promise<Buffer> {
    const { logoBase64, logoFormat } =
      await this.resolveChecklistCompanyLogo(checklist);

    const code = this.buildChecklistDocumentCode(checklist);
    let validationToken: string | null = null;
    try {
      validationToken = await this.publicValidationGrantService.issueToken({
        code,
        companyId: checklist.company_id,
        portal: 'checklist_public_validation',
        documentId: checklist.id,
      });
    } catch {
      // geração resiliente mesmo sem token
    }
    const validationUrl = this.buildChecklistPublicValidationUrl(
      code,
      validationToken,
    );

    const doc = new jsPDF({
      orientation: 'portrait',
      unit: 'mm',
      format: 'a4',
    });
    const ctx: StandardPdfContext = { doc, y: STANDARD_PDF.contentTopY };

    const topicsForPdf = this.buildChecklistTopicsFromItems(
      Array.isArray(checklist.itens) ? checklist.itens : [],
    );
    const allItems = topicsForPdf.flatMap((t) =>
      Array.isArray(t.itens) ? t.itens : [],
    );
    const conformes = allItems.filter(
      (item) => this.normalizeChecklistPdfStatus(item.status) === 'Conforme',
    ).length;
    const naoConformes = allItems.filter(
      (item) =>
        this.normalizeChecklistPdfStatus(item.status) === 'Não Conforme',
    ).length;
    const score =
      allItems.length > 0 ? Math.round((conformes / allItems.length) * 100) : 0;

    const company = checklist.company as
      (Checklist['company'] & { cnpj?: string | null }) | undefined;
    const companyName = resolveCompanyNameWithoutCnpj(
      company?.razao_social || checklist.company_id,
      company?.cnpj,
    );

    drawStandardMetadataGrid(ctx, 'Identificação e resumo do checklist', [
      { label: 'Código', value: code },
      { label: 'Título', value: checklist.titulo },
      { label: 'Empresa', value: companyName || checklist.company_id },
      ...(company?.cnpj ? [{ label: 'CNPJ', value: company.cnpj }] : []),
      { label: 'Categoria', value: checklist.categoria },
      { label: 'Status', value: checklist.status || 'Pendente' },
      { label: 'Data', value: formatBrDate(checklist.data) },
      { label: 'Inspetor', value: checklist.inspetor?.nome },
      { label: 'Site / Obra', value: checklist.site?.nome },
      {
        label: 'Equipamento',
        value: checklist.equipamento || checklist.maquina,
      },
      { label: 'Periodicidade', value: checklist.periodicidade },
      { label: 'Tópicos', value: topicsForPdf.length || 1 },
      {
        label: 'Conformidade',
        value: `${score}% (${conformes}/${allItems.length} conformes, ${naoConformes} não conformes)`,
      },
    ]);

    if (checklist.descricao) {
      drawStandardNarrativeSection(
        ctx,
        'Escopo e observações gerais',
        checklist.descricao,
      );
    }

    if (checklist.foto_equipamento) {
      try {
        const { data: imgData, format } = await this.resolveChecklistPdfImage(
          checklist.foto_equipamento,
          checklist.id,
        );
        ensureStandardSpace(ctx, STANDARD_PDF.sectionBandHeight + 66);
        const imgTop = drawStandardSectionBand(
          doc,
          ctx.y,
          'Evidência do equipamento',
        );
        doc.setFillColor(...STANDARD_PDF.white);
        doc.setDrawColor(...STANDARD_PDF.gridBorder);
        doc.setLineWidth(STANDARD_PDF.gridLineWidth);
        doc.rect(
          STANDARD_PDF.margin,
          imgTop,
          STANDARD_PDF.contentWidth,
          64,
          'FD',
        );
        doc.addImage(
          imgData,
          format,
          STANDARD_PDF.margin + 3,
          imgTop + 2,
          60,
          60,
        );
        ctx.y = imgTop + 68.5;
      } catch (e) {
        this.logger.error('Erro ao adicionar imagem do equipamento:', e);
      }
    }

    const col0 = 78;
    const col1 = 30;
    const col2 = 24;
    const col3 = STANDARD_PDF.contentWidth - col0 - col1 - col2;

    for (const topic of topicsForPdf) {
      const topicItems = Array.isArray(topic.itens) ? topic.itens : [];
      const topicConformes = topicItems.filter(
        (item) => this.normalizeChecklistPdfStatus(item.status) === 'Conforme',
      ).length;
      const barrierLabel =
        topic.status_barreira === 'rompida'
          ? ' - Barreira rompida'
          : topic.status_barreira === 'degradada'
            ? ' - Barreira degradada'
            : topic.status_barreira === 'integra'
              ? ' - Barreira íntegra'
              : '';
      const topicTitle = `${topic.titulo}${barrierLabel} (${topicConformes}/${topicItems.length} conformes)`;

      const rows = topicItems.map((item, index) => {
        const itemNumber =
          typeof item.ordem_item === 'number' &&
          Number.isFinite(item.ordem_item)
            ? item.ordem_item
            : index + 1;
        const subitemsText =
          Array.isArray(item.subitens) && item.subitens.length
            ? item.subitens
                .map((subitem, subIndex) => {
                  const label =
                    typeof subitem.ordem === 'number' &&
                    Number.isFinite(subitem.ordem)
                      ? this.buildChecklistAlphabeticLabel(subitem.ordem - 1)
                      : this.buildChecklistAlphabeticLabel(subIndex);
                  const suffix =
                    subitem.status === undefined || subitem.status === null
                      ? ''
                      : ` - ${this.normalizeChecklistPdfStatus(subitem.status)}`;
                  return `${label}) ${cleanWinAnsi(subitem.texto)}${suffix}`;
                })
                .join('\n')
            : '';
        const itemText = `${itemNumber}. ${cleanWinAnsi(item.item)}`;
        return [
          subitemsText ? `${itemText}\n${subitemsText}` : itemText,
          this.formatChecklistPdfResponseType(item.tipo_resposta),
          this.normalizeChecklistPdfStatus(item.status),
          cleanWinAnsi(item.observacao),
        ];
      });

      if (topic.descricao?.trim()) {
        drawStandardNarrativeSection(
          ctx,
          `${topic.titulo} - Descrição`,
          topic.descricao,
        );
      }

      drawStandardAutoTable(ctx, autoTable, {
        title: topicTitle,
        head: [['Item avaliado', 'Tipo', 'Status', 'Observação']],
        body: rows,
        columnStyles: {
          0: { cellWidth: col0 },
          1: { cellWidth: col1 },
          2: { cellWidth: col2 },
          3: { cellWidth: col3 },
        },
      });
    }

    const signatures = await this.signaturesService.findByDocument(
      checklist.id,
      'CHECKLIST',
    );
    const sigEntries: StandardSignatureEntry[] = signatures.map((sig) => {
      let imageData: string | null = null;
      let imageFormat: 'PNG' | 'JPEG' = 'PNG';
      if (sig.signature_data) {
        try {
          const resolved = this.resolvePdfImage(sig.signature_data);
          imageData = resolved.data;
          imageFormat = resolved.format;
        } catch (e) {
          this.logger.error('Erro ao adicionar imagem de assinatura:', e);
        }
      }
      return {
        label: checklistSignatureTypeLabel(sig.type),
        name: sig.user?.nome || 'Usuário',
        date: formatBrDateTime(sig.signed_at || sig.created_at),
        imageData,
        imageFormat,
      };
    });

    await drawStandardClosingBlock(ctx, {
      code,
      validationUrl,
      signatures: sigEntries,
      subtitle: 'Valide por QR Code, código público ou URL abaixo.',
    });

    applyStandardHeadersAndFooters(
      doc,
      {
        title: 'CHECKLIST DE INSPEÇÃO',
        code,
        isDocumentNumber: false,
        version: '1',
        date: formatBrDate(checklist.data),
        status: checklist.status || 'Pendente',
        companyName: companyName || checklist.company_id,
        logoBase64,
        logoFormat,
        isDraft: false,
      },
      {
        code,
        generatedAt: formatBrDateTime(new Date()),
        isDraft: false,
      },
    );

    return Buffer.from(doc.output('arraybuffer'));
  }

  async createWeldingMachineTemplate() {
    const presetKey: ChecklistPresetSeedKey = 'welding-machine';
    const seed = getChecklistPresetSeedByKey(presetKey);
    const companyId = this.tenantService.getTenantId();
    if (!companyId) {
      throw new BadRequestException(
        'Não foi possível identificar a empresa para criar o template.',
      );
    }
    if (!seed) {
      throw new BadRequestException(
        'Não foi possível localizar o modelo padrão de máquina de solda.',
      );
    }

    const existing = await this.checklistsRepository.findOne({
      where: [seed.titulo, ...(seed.aliases ?? [])].map((titulo) => ({
        titulo,
        is_modelo: true,
        company_id: companyId,
        deleted_at: IsNull(),
      })),
    });
    if (existing) {
      this.logger.warn(
        `Template de máquina de solda já existe para a empresa ${companyId} com o título "${existing.titulo}".`,
      );
      return existing;
    }

    const checklist = this.checklistsRepository.create({
      ...this.buildPresetTemplateDefinition(seed),
      data: new Date(),
      status: 'Pendente',
      company_id: companyId,
      is_modelo: true,
      ativo: true,
    });

    return this.checklistsRepository.save(checklist);
  }

  private async ensureCompanyPresetsExist(companyId: string): Promise<void> {
    const count = await this.checklistsRepository.count({
      where: { company_id: companyId, is_modelo: true, deleted_at: IsNull() },
    });
    if (count === 0) {
      this.logger.log(
        `Primeiro acesso à biblioteca de modelos — bootstrap automático para empresa ${companyId}`,
      );
      await this.createPresetTemplates();
    }
  }

  async createPresetTemplates() {
    const companyId = this.tenantService.getTenantId();
    if (!companyId) {
      throw new BadRequestException(
        'Não foi possível identificar a empresa para criar os templates.',
      );
    }

    const existingTemplates = await this.checklistsRepository.find({
      where: { company_id: companyId, is_modelo: true, deleted_at: IsNull() },
      select: ['titulo'],
    });
    const existingTitles = new Set(
      existingTemplates.map((item) => item.titulo),
    );

    const templatesToCreate = CHECKLIST_PRESET_SEEDS.filter(
      (seed) => !this.presetSeedHasExistingTitle(seed, existingTitles),
    ).map((seed) =>
      this.checklistsRepository.create({
        ...this.buildPresetTemplateDefinition(seed),
        data: new Date(),
        status: 'Pendente',
        company_id: companyId,
        is_modelo: true,
        ativo: true,
      }),
    );

    if (templatesToCreate.length === 0) {
      return {
        created: 0,
        skipped: CHECKLIST_PRESET_SEEDS.length,
        templates: existingTemplates,
      };
    }

    const saved = await this.checklistsRepository.save(templatesToCreate);
    return {
      created: saved.length,
      skipped: CHECKLIST_PRESET_SEEDS.length - saved.length,
      templates: saved,
    };
  }

  async fillFromTemplate(
    templateId: string,
    fillData: UpdateChecklistDto,
  ): Promise<ChecklistResponseDto> {
    const template = await this.findOneEntity(templateId);
    if (!template.is_modelo) {
      throw new BadRequestException(
        'O checklist especificado não é um template',
      );
    }

    const newChecklist = this.buildChecklistFromTemplate(template, fillData);
    newChecklist.foto_equipamento =
      this.normalizeChecklistPhotoReference(
        newChecklist.foto_equipamento,
        'Foto do equipamento',
      ) ?? '';
    newChecklist.status = this.deriveChecklistStatus(newChecklist);
    this.assertChecklistExecutionRequirements(newChecklist);
    await this.validateChecklistRelations(newChecklist);
    const saved = await this.checklistsRepository.save(newChecklist);

    try {
      this.notificationsGateway.sendToCompany(
        saved.company_id,
        'checklist:created',
        { id: saved.id, titulo: saved.titulo },
      );
    } catch (e) {
      this.logger.error('Falha ao enviar notificação de checklist criado', e);
    }

    this.logChecklistEvent('checklist_filled_from_template', saved, {
      templateId: template.id,
      status: saved.status,
      itemsCount: Array.isArray(saved.itens) ? saved.itens.length : 0,
    });

    return this.toChecklistResponse(saved);
  }

  savePdfToStorage(id: string): Promise<{
    fileKey: string;
    folderPath: string;
    fileUrl: string | null;
    url: string | null;
    originalName: string;
    entityId: string;
    hasFinalPdf: true;
    availability: 'ready' | 'registered_without_signed_url';
    message: string;
  }> {
    return Promise.reject(
      new GoneException(
        `O fluxo legado savePdfToStorage do checklist (${id}) foi descontinuado. Use attachPdf com o PDF oficial governado.`,
      ),
    );
  }

  async attachPdf(
    id: string,
    file: Express.Multer.File,
    userId?: string,
  ): Promise<{ fileKey: string; folderPath: string; originalName: string }> {
    const checklist = await this.findOneEntity(id);
    const loadedVersion = checklist.row_version;
    await this.assertChecklistReadyForFinalPdf(checklist);

    const documentDate = this.getChecklistDocumentDate(checklist);
    const year = documentDate.getFullYear();
    const weekNumber = String(getIsoWeekNumber(documentDate) || 1).padStart(
      2,
      '0',
    );
    const fileKey = this.documentStorageService.generateDocumentKey(
      checklist.company_id,
      'checklists',
      checklist.id,
      file.originalname,
      {
        folderSegments: [
          ...(checklist.site_id ? ['sites', checklist.site_id] : []),
          String(year),
          `week-${weekNumber}`,
        ],
      },
    );
    const folderPath = fileKey.split('/').slice(0, -1).join('/');

    const uploadedReference =
      await this.documentStorageService.uploadFileWithCapability(
        this.documentStorageService.referenceForExistingObject(
          fileKey,
          { resourceType: 'checklist', resourceId: checklist.id },
          'p1-document-storage-uploadFile',
        ),
        file.buffer,
        file.mimetype,
      );

    try {
      await this.documentGovernanceService.registerFinalDocument({
        companyId: checklist.company_id,
        module: 'checklist',
        entityId: checklist.id,
        title: checklist.titulo,
        documentDate,
        documentCode: this.buildChecklistDocumentCode(checklist),
        fileKey,
        folderPath,
        originalName: file.originalname,
        mimeType: file.mimetype,
        createdBy: userId || RequestContext.getUserId() || undefined,
        fileBuffer: file.buffer,
        persistEntityMetadata: async (manager) => {
          // As pré-condições acima (status, assinaturas) foram conferidas numa
          // leitura anterior ao upload; se o checklist mudou desde então, o PDF
          // não pode ser vinculado a ele (o `catch` abaixo apaga o arquivo).
          await lockAndAssertRowVersion(
            manager,
            Checklist,
            checklist.id,
            loadedVersion,
            'O checklist',
          );
          // SGS-CHK-CON-007: conditional update prevents double-emission race —
          // two concurrent attachPdf requests both pass assertChecklistReadyForFinalPdf
          // but only the first one's UPDATE matches (pdf_file_key IS NULL).
          const result = await manager.getRepository(Checklist).update(
            { id: checklist.id, pdf_file_key: IsNull() },
            {
              pdf_file_key: fileKey,
              pdf_folder_path: folderPath,
              pdf_original_name: file.originalname,
            },
          );
          if (result.affected !== 1) {
            throw new ConflictException(
              'O checklist já possui PDF final anexado.',
            );
          }
        },
      });

      this.logChecklistEvent('checklist_pdf_attached', checklist, {
        keyFingerprint: storageKeyFingerprint(fileKey),
        folderPath,
        originalName: file.originalname,
      });

      return {
        fileKey,
        folderPath,
        originalName: file.originalname,
      };
    } catch (error) {
      await cleanupUploadedFile(
        this.logger,
        `checklist:${checklist.id}`,
        fileKey,
        (key) =>
          uploadedReference.key === key
            ? this.documentStorageService.deleteFile(uploadedReference)
            : Promise.resolve(),
      );
      this.rethrowHttpAware(error, 'Falha ao anexar PDF final do checklist.');
    }
  }

  async getPdfAccess(id: string): Promise<ChecklistPdfAccessResponse> {
    const checklist = await this.findOneEntity(id);
    if (!checklist.pdf_file_key) {
      const response: ChecklistPdfAccessResponse = {
        entityId: checklist.id,
        fileKey: null,
        folderPath: null,
        originalName: null,
        url: null,
        hasFinalPdf: false,
        availability: 'not_emitted',
        message: 'O checklist ainda não possui PDF final emitido.',
      };
      this.logChecklistEvent('checklist_pdf_access_checked', checklist, {
        availability: response.availability,
      });
      return response;
    }

    let url: string | null;
    let availability: ChecklistPdfAccessAvailability = 'ready';
    let message = 'PDF final do checklist disponível para acesso.';
    try {
      url = await this.documentStorageService.getSignedUrl(
        this.documentStorageService.referenceForExistingObject(
          checklist.pdf_file_key,
          {
            resourceType: 'checklist',
            resourceId: checklist.id,
          },
          'p1-document-storage-getSignedUrl',
        ),
      );
      if (!url) {
        availability = 'registered_without_signed_url';
        message =
          'PDF final registrado, mas a URL assinada não está disponível no momento.';
      }
    } catch {
      url = null;
      availability = 'registered_without_signed_url';
      message =
        'PDF final registrado, mas a URL assinada não está disponível no momento.';
    }

    const response: ChecklistPdfAccessResponse = {
      entityId: checklist.id,
      fileKey: checklist.pdf_file_key,
      folderPath: checklist.pdf_folder_path,
      originalName: checklist.pdf_original_name,
      url,
      hasFinalPdf: true,
      availability,
      message,
    };

    this.logChecklistEvent('checklist_pdf_access_checked', checklist, {
      availability: response.availability,
      hasUrl: Boolean(response.url),
    });

    return response;
  }

  async count(options?: { where?: Record<string, unknown> }): Promise<number> {
    const { companyId, siteIds, siteScope, isSuperAdmin } =
      this.getTenantContextOrThrow();
    const where = options?.where || {};
    const effectiveWhere =
      'deleted_at' in where ? where : { ...where, deleted_at: IsNull() };
    const scopedWhere =
      !isSuperAdmin && siteScope !== 'all'
        ? { ...effectiveWhere, site_id: In(siteIds) }
        : effectiveWhere;
    return this.checklistsRepository.count({
      where: { ...scopedWhere, company_id: companyId },
    });
  }

  async listStoredFiles(filters: WeeklyBundleFilters) {
    const files = await this.documentGovernanceService.listFinalDocuments(
      'checklist',
      filters,
    );
    const allowedIds = await this.getAllowedChecklistIdsForCurrentScope();
    if (!allowedIds) {
      return files;
    }

    return files.filter((file) => allowedIds.has(file.entityId));
  }

  async getWeeklyBundle(filters: WeeklyBundleFilters) {
    const files = await this.listStoredFiles(filters);
    return this.documentBundleService.buildWeeklyPdfBundle(
      'Checklist',
      filters,
      files.map((file) => ({
        fileKey: file.fileKey,
        resourceType: 'checklist',
        resourceId: file.entityId,
        title: file.title,
        originalName: file.originalName,
        date: file.date,
      })),
    );
  }

  async importFromWord(
    fileBuffer: Buffer,
    mimetype: string,
    originalname: string,
  ): Promise<ChecklistResponseDto> {
    const tenantId = this.tenantService.getTenantId();
    this.logger.log(`Importando checklist do Word para empresa: ${tenantId}`);

    // 1. Extrair texto do arquivo Word/PDF
    const rawText = await this.fileParserService.extractText(
      fileBuffer,
      mimetype,
      originalname,
    );

    if (!rawText || rawText.trim().length < 10) {
      throw new BadRequestException(
        'O arquivo não contém texto suficiente para extrair um checklist.',
      );
    }

    // 2. Enviar para o runtime LLM configurado e estruturar como checklist.
    // A mesma resolução fornece chave, URL e modelo, impedindo mistura entre
    // credencial OpenAI e endpoint NVIDIA.
    const llm = resolveAiLlmRuntimeConfig(this.configService);

    let structured: {
      titulo: string;
      descricao: string;
      categoria: string;
      periodicidade: string;
      nivel_risco_padrao: string;
      itens: Array<{
        item: string;
        tipo_resposta: string;
        obrigatorio: boolean;
      }>;
    };

    if (!isConfiguredAiLlmRuntime(llm)) {
      this.logger.warn(
        `Runtime de IA ${llm.configuredProvider} não configurado; usando stub de importação.`,
      );
      structured = {
        titulo:
          originalname.replace(/\.(docx?|pdf)$/i, '').trim() ||
          'Checklist Importado',
        descricao:
          'Modelo importado de arquivo. Edite os itens conforme necessário.',
        categoria: 'SST',
        periodicidade: 'Por tarefa',
        nivel_risco_padrao: 'Médio',
        itens: rawText
          .split('\n')
          .map((line) => line.trim())
          .filter((line) => line.length > 3)
          .slice(0, 30)
          .map((line) => ({
            item: line,
            tipo_resposta: 'sim_nao_na',
            obrigatorio: true,
          })),
      };
    } else {
      const systemPrompt = `Você é um especialista em segurança do trabalho (SST/NR).
Analise o texto extraído de um documento Word e estruture-o como um checklist de inspeção SST.
Retorne SOMENTE um JSON válido, sem markdown, sem explicações adicionais.
Formato obrigatório:
{
  "titulo": "título do checklist (curto, descritivo)",
  "descricao": "descrição do propósito do checklist",
  "categoria": "SST|Qualidade|Equipamento|Atividade Crítica|Manutenção",
  "periodicidade": "Diário|Semanal|Mensal|Por tarefa|Por turno|Por entrada",
  "nivel_risco_padrao": "Baixo|Médio|Alto|Crítico",
  "itens": [
    {
      "item": "descrição do item a verificar",
      "tipo_resposta": "sim_nao_na|conforme|texto|sim_nao",
      "obrigatorio": true
    }
  ]
}
Regras:
- Extraia apenas itens que são verificações concretas (não cabeçalhos ou rodapés)
- Prefira tipo_resposta "sim_nao_na" para verificações binárias
- Use "texto" para itens que pedem descrição ou observação
- Limite a no máximo 50 itens`;

      const userPrompt = `Texto extraído do documento "${originalname}":\n\n${rawText.slice(0, 6000)}`;

      const response = await requestOpenAiChatCompletionResponse({
        runtime: llm,
        body: {
          model: llm.model,
          messages: [
            { role: 'system', content: systemPrompt },
            { role: 'user', content: userPrompt },
          ],
          temperature: 0.2,
          max_tokens: 4000,
          reasoning_effort: llm.reasoningEffort,
        },
        configService: this.configService,
        integration: this.integrationResilienceService,
        circuitBreaker: this.openAiCircuitBreaker,
      });

      if (!response.ok) {
        throw new BadRequestException(
          `Erro ao processar com IA: ${response.status} ${response.statusText}`,
        );
      }

      const json = (await response.json()) as {
        choices: Array<{ message: { content: string } }>;
      };
      const content = json.choices?.[0]?.message?.content || '';

      try {
        const jsonMatch = content.match(/\{[\s\S]*\}/);
        if (!jsonMatch) {
          throw new BadRequestException('JSON não encontrado na resposta');
        }
        const parsed = JSON.parse(jsonMatch[0]) as Record<string, unknown>;
        const parsedItems = Array.isArray(parsed.itens) ? parsed.itens : [];

        structured = {
          titulo:
            typeof parsed.titulo === 'string' && parsed.titulo.trim()
              ? parsed.titulo.trim()
              : originalname.replace(/\.(docx?|pdf)$/i, '').trim() ||
                'Checklist Importado',
          descricao:
            typeof parsed.descricao === 'string' ? parsed.descricao : '',
          categoria:
            typeof parsed.categoria === 'string' ? parsed.categoria : 'SST',
          periodicidade:
            typeof parsed.periodicidade === 'string'
              ? parsed.periodicidade
              : 'Por tarefa',
          nivel_risco_padrao:
            typeof parsed.nivel_risco_padrao === 'string'
              ? parsed.nivel_risco_padrao
              : 'Médio',
          itens: parsedItems
            .map((item) => {
              const current =
                item && typeof item === 'object'
                  ? (item as Record<string, unknown>)
                  : null;
              if (!current || typeof current.item !== 'string') {
                return null;
              }
              return {
                item: current.item,
                tipo_resposta:
                  typeof current.tipo_resposta === 'string'
                    ? current.tipo_resposta
                    : 'sim_nao_na',
                obrigatorio: current.obrigatorio !== false,
              };
            })
            .filter(
              (
                item,
              ): item is {
                item: string;
                tipo_resposta: string;
                obrigatorio: boolean;
              } => item !== null,
            ),
        };
      } catch {
        throw new BadRequestException(
          'Não foi possível interpretar a resposta da IA. Tente novamente ou ajuste o arquivo.',
        );
      }
    }

    if (!structured.itens?.length) {
      throw new BadRequestException(
        'Nenhum item de checklist foi identificado no documento.',
      );
    }

    // 3. Criar checklist como modelo (is_modelo = true)
    // SECURITY: sanitize all free-text fields from AI/stub import path (bypasses DTO @Transform)
    const sanitizedTitulo = sanitizePlainText(
      structured.titulo || 'Checklist Importado',
    ) as string;
    const sanitizedDescricao = structured.descricao
      ? (sanitizePlainText(structured.descricao) as string)
      : '';
    const sanitizedCategoria = structured.categoria
      ? (sanitizePlainText(structured.categoria) as string)
      : 'SST';
    const sanitizedPeriodicidade = structured.periodicidade
      ? (sanitizePlainText(structured.periodicidade) as string)
      : 'Por tarefa';
    const sanitizedNivel = structured.nivel_risco_padrao
      ? (sanitizePlainText(structured.nivel_risco_padrao) as string)
      : 'Médio';

    const checklist = this.checklistsRepository.create({
      titulo: sanitizedTitulo,
      descricao: sanitizedDescricao,
      categoria: sanitizedCategoria,
      periodicidade: sanitizedPeriodicidade,
      nivel_risco_padrao: sanitizedNivel,
      itens: structured.itens.map((item, idx) => ({
        id: `item-${idx + 1}`,
        item: sanitizePlainText(item.item) as string,
        tipo_resposta: (item.tipo_resposta ||
          'sim_nao_na') as ChecklistItemValue['tipo_resposta'],
        obrigatorio: item.obrigatorio !== false,
        status: 'ok',
        peso: 1,
        observacao: '',
      })) as ChecklistItemValue[],
      is_modelo: true,
      status: 'Pendente',
      data: new Date().toISOString().split('T')[0],
      company_id: tenantId || '',
    });

    const saved = await this.checklistsRepository.save(checklist);
    this.logger.log(
      `Checklist importado do Word salvo como modelo: ${saved.id}`,
    );
    return this.toChecklistResponse(saved);
  }

  /** Validação pública por código de documento (ex.: CHK-2026-XXXXXXXX) */
  async validateByCode(
    code: string,
    companyId: string,
  ): Promise<{
    valid: boolean;
    code?: string;
    message?: string;
  }> {
    const normalized = code.trim().toUpperCase();

    if (!normalized.startsWith('CHK-')) {
      return {
        valid: false,
        message: 'Código inválido ou expirado.',
      };
    }

    const validation = await this.documentRegistryService.validatePublicCode({
      code: normalized,
      companyId,
      expectedModule: 'checklist',
    });

    if (!validation.valid) {
      return {
        valid: false,
        code: normalized,
        message: validation.message,
      };
    }

    return {
      valid: true,
      code: normalized,
    };
  }

  async validateByCodeLegacy(code: string): Promise<{
    valid: boolean;
    code?: string;
    message?: string;
  }> {
    const normalized = code.trim().toUpperCase();
    if (!normalized.startsWith('CHK-')) {
      return {
        valid: false,
        message: 'Código inválido ou expirado.',
      };
    }

    return this.documentRegistryService.validateLegacyPublicCode({
      code: normalized,
      expectedModule: 'checklist',
    });
  }
}
