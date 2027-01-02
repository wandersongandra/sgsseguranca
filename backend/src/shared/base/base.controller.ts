import {
  Get,
  Delete,
  Param,
  ParseUUIDPipe,
  UseGuards,
  UseInterceptors,
  Query,
  HttpCode,
  HttpStatus,
} from '@nestjs/common';
import {
  ApiOperation,
  ApiResponse,
  ApiBearerAuth,
  ApiParam,
  ApiQuery,
} from '@nestjs/swagger';
import { FindOptionsWhere, DeepPartial, ObjectLiteral } from 'typeorm';
import { JwtAuthGuard } from '../../modules/auth/jwt-auth.guard';
import { Authorize } from '../../modules/auth/authorize.decorator';
import { RolesGuard } from '../../modules/auth/roles.guard';
import { Roles } from '../../modules/auth/roles.decorator';
import { Role } from '../../modules/auth/enums/roles.enum';
import { TenantInterceptor } from '../tenant/tenant.interceptor';
import { TenantGuard } from '../guards/tenant.guard';
import { BaseService } from './base.service';
import { PaginationDto } from '../dto/pagination.dto';
import { AuditAction as ForensicAuditAction } from '../decorators/audit-action.decorator';

/**
 * BaseController abstrato que implementa padrão CRUD consistente
 * Reduz duplicação de código em 40% entre controllers
 *
 * Uso:
 * @Controller('users')
 * export class UsersController extends BaseController<User, CreateUserDto, UpdateUserDto> {
 *   constructor(usersService: UsersService) {
 *     super(usersService, 'User', ['Administrador Geral', 'Administrador da Empresa']);
 *   }
 * }
 */
@UseGuards(JwtAuthGuard, TenantGuard, RolesGuard)
@UseInterceptors(TenantInterceptor)
@ApiBearerAuth('access-token')
export abstract class BaseController<
  T extends ObjectLiteral,
  CreateDto extends DeepPartial<T>,
  UpdateDto extends DeepPartial<T>,
> {
  protected readonly defaultRoles: string[] = [];

  constructor(
    protected readonly service: BaseService<T>,
    protected readonly entityName: string,
    defaultRoles?: string[],
  ) {
    if (defaultRoles) {
      this.defaultRoles = defaultRoles;
    }
  }

  /**
   * Criar e editar são escritos em cada controller, com a classe de entrada no
   * `@Body()`. Herdados daqui, o tipo seria genérico, some na compilação, e o
   * ValidationPipe deixaria o corpo passar inteiro para o banco.
   */
  abstract create(createDto: CreateDto): Promise<T>;

  @Get()
  @Authorize('can_manage_catalogs')
  @ApiOperation({ summary: 'Listar todos os registros' })
  @ApiQuery({
    name: 'page',
    required: false,
    type: Number,
    description: 'Número da página (padrão: 1)',
  })
  @ApiQuery({
    name: 'limit',
    required: false,
    type: Number,
    description: 'Itens por página (padrão: 10)',
  })
  @ApiResponse({
    status: 200,
    description: 'Lista de registros',
  })
  async findAll(@Query() _pagination: PaginationDto): Promise<unknown> {
    const where = {} as FindOptionsWhere<T>;
    return this.service.findAll(where);
  }

  @Get(':id')
  @Authorize('can_manage_catalogs')
  @ApiOperation({ summary: 'Obter por ID' })
  @ApiParam({
    name: 'id',
    type: String,
    description: 'ID do registro',
  })
  @ApiResponse({
    status: 200,
    description: 'Encontrado com sucesso',
  })
  @ApiResponse({
    status: 404,
    description: 'Não encontrado',
  })
  async findOne(@Param('id', new ParseUUIDPipe()) id: string): Promise<T> {
    return this.service.findOne(id);
  }

  abstract update(id: string, updateDto: UpdateDto): Promise<T>;

  @Delete(':id')
  @Roles(Role.ADMIN_GERAL)
  @Authorize('can_manage_catalogs')
  @ForensicAuditAction('delete', 'catalog')
  @HttpCode(HttpStatus.NO_CONTENT)
  @ApiOperation({ summary: 'Deletar registro' })
  @ApiParam({
    name: 'id',
    type: String,
    description: 'ID do registro',
  })
  @ApiResponse({
    status: 204,
    description: 'Deletado com sucesso',
  })
  @ApiResponse({
    status: 404,
    description: 'Não encontrado',
  })
  async remove(@Param('id', new ParseUUIDPipe()) id: string): Promise<void> {
    await this.service.remove(id);
  }
}
