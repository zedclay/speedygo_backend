import 'reflect-metadata';
import { PATH_METADATA, METHOD_METADATA } from '@nestjs/common/constants';
import { RequestMethod } from '@nestjs/common';
import { REQUIRED_PERMISSIONS_KEY } from '../../../../authorization/require-permissions.decorator';
import { ADMIN_PERMISSIONS } from '../../../domain/admin-permissions';
import { AdminCustomerController } from './admin-customer.controller';

describe('AdminCustomerController routes + permissions', () => {
  const proto = AdminCustomerController.prototype as unknown as Record<
    string,
    object
  >;
  const required = (name: string) =>
    Reflect.getMetadata(REQUIRED_PERMISSIONS_KEY, proto[name]) as
      string[] | undefined;
  const route = (name: string) => ({
    path: Reflect.getMetadata(PATH_METADATA, proto[name]) as string,
    method: Reflect.getMetadata(METHOD_METADATA, proto[name]) as RequestMethod,
  });

  it('read routes require customers.read', () => {
    for (const handler of ['list', 'get', 'addresses', 'complaints', 'notes']) {
      expect(required(handler)).toEqual([ADMIN_PERMISSIONS.CUSTOMERS_READ]);
    }
  });

  it('suspend + reactivate require customers.suspend only', () => {
    expect(required('suspend')).toEqual(['customers.suspend']);
    expect(required('reactivate')).toEqual(['customers.suspend']);
  });

  it('note creation requires customers.notes.manage only', () => {
    expect(required('createNote')).toEqual(['customers.notes.manage']);
  });

  it('exposes the paths Admin Web calls', () => {
    expect(route('suspend')).toEqual({
      path: ':id/suspend',
      method: RequestMethod.POST,
    });
    expect(route('reactivate')).toEqual({
      path: ':id/reactivate',
      method: RequestMethod.POST,
    });
    expect(route('addresses').path).toBe(':id/addresses');
    expect(route('complaints').path).toBe(':id/complaints');
    expect(route('notes').path).toBe(':id/notes');
    expect(route('createNote')).toEqual({
      path: ':id/notes',
      method: RequestMethod.POST,
    });
  });
});
