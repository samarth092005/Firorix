/**
 * FioriX — Sprint 6B: SAP OData V2/V4 Discovery & CAP External Service Importer Tests
 */

import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { SapODataMetadataImporter } from '../src/infrastructure/connectivity/sapODataMetadataImporter.js';
import { SapConnectivityProvider } from '../src/infrastructure/connectivity/sapConnectivityProvider.js';
import { SapHttpClient } from '../src/infrastructure/connectivity/sapHttpClient.js';

const V2_EDMX = `<?xml version="1.0" encoding="utf-8"?>
<edmx:Edmx Version="1.0" xmlns:edmx="http://schemas.microsoft.com/ado/2007/06/edmx">
  <edmx:DataServices m:DataServiceVersion="2.0" xmlns:m="http://schemas.microsoft.com/ado/2007/08/dataservices/metadata">
    <Schema Namespace="API_SALES_ORDER_SRV" xmlns="http://schemas.microsoft.com/ado/2008/09/edm">
      <EntityType Name="A_SalesOrderType">
        <Key><PropertyRef Name="SalesOrder"/></Key>
        <Property Name="SalesOrder" Type="Edm.String" Nullable="false" MaxLength="10"/>
        <Property Name="SalesOrderType" Type="Edm.String" MaxLength="4"/>
        <Property Name="TotalNetAmount" Type="Edm.Decimal" Precision="15" Scale="2"/>
        <NavigationProperty Name="to_Item" Relationship="API_SALES_ORDER_SRV.assoc_Items" FromRole="FromRole" ToRole="ToRole"/>
      </EntityType>
      <EntityType Name="A_SalesOrderItemType">
        <Key>
          <PropertyRef Name="SalesOrder"/>
          <PropertyRef Name="SalesOrderItem"/>
        </Key>
        <Property Name="SalesOrder" Type="Edm.String" Nullable="false" MaxLength="10"/>
        <Property Name="SalesOrderItem" Type="Edm.String" Nullable="false" MaxLength="6"/>
        <Property Name="Material" Type="Edm.String" MaxLength="40"/>
      </EntityType>
      <Association Name="assoc_Items">
        <End Type="API_SALES_ORDER_SRV.A_SalesOrderType" Multiplicity="1" Role="FromRole"/>
        <End Type="API_SALES_ORDER_SRV.A_SalesOrderItemType" Multiplicity="*" Role="ToRole"/>
      </Association>
      <EntityContainer Name="API_SALES_ORDER_SRV_Entities" m:IsDefaultEntityContainer="true">
        <EntitySet Name="A_SalesOrder" EntityType="API_SALES_ORDER_SRV.A_SalesOrderType"/>
        <EntitySet Name="A_SalesOrderItem" EntityType="API_SALES_ORDER_SRV.A_SalesOrderItemType"/>
      </EntityContainer>
    </Schema>
  </edmx:DataServices>
</edmx:Edmx>`;

const V4_EDMX = `<?xml version="1.0" encoding="utf-8"?>
<edmx:Edmx Version="4.0" xmlns:edmx="http://docs.oasis-open.org/odata/ns/edmx">
  <edmx:DataServices>
    <Schema Namespace="API_PURCHASEORDER_2" xmlns="http://docs.oasis-open.org/odata/ns/edm">
      <ComplexType Name="AddressType">
        <Property Name="City" Type="Edm.String"/>
      </ComplexType>
      <EntityType Name="PurchaseOrder">
        <Key><PropertyRef Name="PurchaseOrder"/></Key>
        <Property Name="PurchaseOrder" Type="Edm.String" Nullable="false" MaxLength="10"/>
        <Property Name="Supplier" Type="Edm.String" MaxLength="10"/>
        <NavigationProperty Name="_PurchaseOrderItem" Type="Collection(API_PURCHASEORDER_2.PurchaseOrderItem)"/>
      </EntityType>
      <EntityType Name="PurchaseOrderItem">
        <Key>
          <PropertyRef Name="PurchaseOrder"/>
          <PropertyRef Name="PurchaseOrderItem"/>
        </Key>
        <Property Name="PurchaseOrder" Type="Edm.String" Nullable="false" MaxLength="10"/>
        <Property Name="PurchaseOrderItem" Type="Edm.String" Nullable="false" MaxLength="5"/>
      </EntityType>
      <EntityContainer Name="Container">
        <EntitySet Name="PurchaseOrder" EntityType="API_PURCHASEORDER_2.PurchaseOrder"/>
      </EntityContainer>
    </Schema>
  </edmx:DataServices>
</edmx:Edmx>`;

test('Sprint 6B — SAP OData V2/V4 Discovery & CAP External Service Import', async (t) => {
  await t.test('1. Parses OData V2 $metadata EDMX and compiles valid CAP CDS & CSN', () => {
    const importer = new SapODataMetadataImporter();
    const parsed = importer.parseEdmxMetadata(V2_EDMX, {
      serviceName: 'API_SALES_ORDER_SRV',
      sourceUrl: 'https://user:secret@s21.corp.internal:8000/sap/opu/odata/sap/API_SALES_ORDER_SRV/$metadata'
    });

    assert.equal(parsed.odataVersion, '2.0');
    assert.equal(parsed.entityTypes.length, 2);
    assert.equal(parsed.entitySets.length, 2);
    assert.ok(!parsed.sourceMetadata.sourceUrl.includes('secret'), 'Credentials must be scrubbed from sourceUrl');

    const ext = importer.generateCapExternalService(parsed);
    assert.equal(ext.cdsFilePath, 'srv/external/API_SALES_ORDER_SRV.cds');
    assert.equal(ext.csnFilePath, 'srv/external/API_SALES_ORDER_SRV.csn');
    assert.ok(ext.cdsContent.includes('entity A_SalesOrderType'));
    assert.ok(ext.cdsContent.includes('to_Item : Association to many A_SalesOrderItemType'));
    assert.ok(ext.csn.definitions['API_SALES_ORDER_SRV.A_SalesOrderType']);
  });

  await t.test('2. Parses OData V4 $metadata EDMX, compiles CAP CSN, and flags unsupported ComplexType', () => {
    const importer = new SapODataMetadataImporter();
    const parsed = importer.parseEdmxMetadata(V4_EDMX, { serviceName: 'API_PURCHASEORDER_2' });

    assert.equal(parsed.odataVersion, '4.0');
    assert.ok(parsed.findings.some((f) => f.code === 'UNSUPPORTED_COMPLEX_TYPE'));

    const ext = importer.generateCapExternalService(parsed);
    assert.ok(ext.cdsContent.includes('_PurchaseOrderItem : Association to many PurchaseOrderItem'));
    assert.ok(ext.csn.definitions['API_PURCHASEORDER_2.PurchaseOrder']);
  });

  await t.test('3. Discovers Gateway Catalog & imports $metadata from mock SAP HTTP server (read-only GET)', async () => {
    const server = http.createServer((req, res) => {
      if (req.url.includes('/IWFND/CATALOGSERVICE')) {
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({
          d: {
            results: [
              { TechnicalServiceName: 'API_SALES_ORDER_SRV', TechnicalServiceVersion: '0001', Title: 'Sales Order API' }
            ]
          }
        }));
        return;
      }
      if (req.url.includes('/sap/opu/odata/sap/API_SALES_ORDER_SRV/$metadata')) {
        res.writeHead(200, { 'Content-Type': 'application/xml' });
        res.end(V2_EDMX);
        return;
      }
      res.writeHead(404);
      res.end();
    });

    await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
    const port = server.address().port;
    t.after(() => new Promise((resolve) => server.close(resolve)));

    const provider = new SapConnectivityProvider({ httpClient: new SapHttpClient({ maxRetries: 0 }) });
    const importer = new SapODataMetadataImporter({ provider });

    const cat = await importer.discoverGatewayServices({
      connectionMode: 'DIRECT_HTTP',
      baseUrl: `http://127.0.0.1:${port}`
    });
    assert.equal(cat.success, true);
    assert.equal(cat.services[0].technicalName, 'API_SALES_ORDER_SRV');

    const imported = await importer.importServiceFromSap('/sap/opu/odata/sap/API_SALES_ORDER_SRV', {
      connectionMode: 'DIRECT_HTTP',
      baseUrl: `http://127.0.0.1:${port}`,
      serviceName: 'API_SALES_ORDER_SRV',
      destinationName: 'S21'
    });
    assert.equal(imported.success, true);
    assert.equal(imported.externalService.odataVersion, '2.0');
    assert.ok(imported.externalService.csn.definitions['API_SALES_ORDER_SRV.A_SalesOrderType']);
  });
});
