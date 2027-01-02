import {
  Body,
  Controller,
  Get,
  Param,
  ParseUUIDPipe,
  Patch,
  Post,
  Query,
} from '@nestjs/common';
import { ApiOperation, ApiTags } from '@nestjs/swagger';
import { EpisService } from './epis.service';
import { BaseController } from '../../shared/base/base.controller';
import { Epi } from './entities/epi.entity';
import { CreateEpiDto } from './dto/create-epi.dto';
import { UpdateEpiDto } from './dto/update-epi.dto';
import { CatalogQueryDto } from '../../shared/dto/catalog-query.dto';
import { Authorize } from '../auth/authorize.decorator';
import { Role } from '../auth/enums/roles.enum';
import { Roles } from '../auth/roles.decorator';

@ApiTags('epis')
@Controller('epis')
export class EpisController extends BaseController<
  Epi,
  CreateEpiDto,
  UpdateEpiDto
> {
  constructor(private readonly episService: EpisService) {
    super(episService, 'EPI');
  }

  @Get()
  @Authorize('can_manage_catalogs')
  findAll(@Query() query: CatalogQueryDto) {
    return this.episService.findPaginated(query);
  }

  @Post()
  @Roles(Role.ADMIN_GERAL, Role.ADMIN_EMPRESA, Role.TST)
  @Authorize('can_manage_catalogs')
  @ApiOperation({ summary: 'Cadastrar EPI' })
  override create(@Body() createDto: CreateEpiDto): Promise<Epi> {
    return this.episService.create(createDto);
  }

  @Patch(':id')
  @Roles(Role.ADMIN_GERAL, Role.ADMIN_EMPRESA, Role.TST)
  @Authorize('can_manage_catalogs')
  @ApiOperation({ summary: 'Editar EPI' })
  override update(
    @Param('id', new ParseUUIDPipe()) id: string,
    @Body() updateDto: UpdateEpiDto,
  ): Promise<Epi> {
    return this.episService.update(id, updateDto);
  }
}
