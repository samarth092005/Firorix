import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { TransactionDiscoveryEngine } from '../src/engine/transactionDiscoveryEngine.js';
import { FioriMatchingEngine, MATCH_CLASSIFICATIONS, RECOMMENDATION_READINESS } from '../src/engine/fioriMatchingEngine.js';
import { technicalEvidenceEngine, CANONICAL_PROVENANCE, normalizeProvenance } from '../src/engine/technicalEvidenceEngine.js';

describe('FioriX Foundation Release — Sprint 0-3 End-to-End Verification', () => {
  it('1. Standard T-code with verified Fiori application uses existing standard app (no screenshot)', async () => {
    const discoveryEngine = new TransactionDiscoveryEngine();
    const matchingEngine = new FioriMatchingEngine();

    const discovery = await discoveryEngine.discover({ tcode: 'f-53', mode: 'MOCK', systemId: 'S21-200-DEMO' });
    assert.equal(discovery.success, true);
    assert.equal(discovery.tcode, 'F-53');
    assert.equal(discovery.classification, 'STANDARD');
    assert.equal(discovery.routing.workflow, 'STANDARD_FIORI_MATCHING');
    assert.equal(discovery.routing.requiresScreenshot, false);
    assert.ok(discovery.standardTechnicalDiscovery);
    assert.equal(discovery.standardTechnicalDiscovery.requiresScreenshot, false);

    const match = await matchingEngine.match({ transaction: discovery });
    assert.equal(match.success, true);
    assert.equal(match.matchClassification, MATCH_CLASSIFICATIONS.VERIFIED_SUCCESSOR);
    assert.equal(match.decision, 'USE_EXISTING_STANDARD_APP');
    assert.equal(match.recommendationReadiness, RECOMMENDATION_READINESS.SUFFICIENT_EVIDENCE_FOR_ASSESSMENT);
    assert.ok(match.bestCandidate);
  });

  it('2. Standard T-code with no suitable Fiori app (complete catalogue) selects BUILD_NEW and prepares autonomousModernizationPrep', async () => {
    const discoveryEngine = new TransactionDiscoveryEngine();
    const matchingEngine = new FioriMatchingEngine();

    const discovery = await discoveryEngine.discover({ tcode: 'OVXI', mode: 'MOCK', systemId: 'S21-200-DEMO' });
    const match = await matchingEngine.match({
      transaction: discovery,
      candidateApps: [],
      catalogueCompleteness: { isComplete: true, completenessState: 'COMPLETE' }
    });

    assert.equal(match.success, true);
    assert.equal(match.matchClassification, MATCH_CLASSIFICATIONS.NO_MATCH_CONFIRMED);
    assert.equal(match.decision, 'BUILD_NEW');
    assert.equal(match.recommendationReadiness, RECOMMENDATION_READINESS.NO_SUITABLE_STANDARD_CANDIDATE);
    assert.ok(match.autonomousModernizationPrep);
    assert.equal(match.autonomousModernizationPrep.readyForAutonomousModernization, true);
    assert.equal(match.autonomousModernizationPrep.path, 'BUILD_NEW');
  });

  it('3. Standard T-code with name-only Fiori candidate classifies as NAME_ONLY_MATCH and continues verification', async () => {
    const matchingEngine = new FioriMatchingEngine();

    const match = await matchingEngine.match({
      transaction: {
        tcode: 'ME99',
        transactionCode: 'ME99',
        transactionDescription: 'Message Output Processing',
        classification: 'STANDARD'
      },
      candidateApps: [
        {
          appId: 'F9999',
          appName: 'ME99 Output Helper',
          description: 'Mentions ME99 in text only without verified successor link',
          appType: 'Transactional',
          uiTechnology: 'SAP Fiori elements',
          productVersion: 'SAP S/4HANA 2023',
          odataServices: ['MM_PUR_MSG_SRV']
        }
      ]
    });

    assert.equal(match.success, true);
    assert.equal(match.matchClassification, MATCH_CLASSIFICATIONS.NAME_ONLY_MATCH);
    assert.equal(match.decision, 'CONTINUE_VERIFICATION');
    assert.equal(match.recommendationReadiness, RECOMMENDATION_READINESS.PARTIAL_EVIDENCE_REQUIRES_REVIEW);
    assert.notEqual(match.matchClassification, MATCH_CLASSIFICATIONS.VERIFIED_SUCCESSOR);
  });

  it('4. Standard T-code with multiple candidates supports comparison matrix and manual selection', async () => {
    const discoveryEngine = new TransactionDiscoveryEngine();
    const matchingEngine = new FioriMatchingEngine();

    const discovery = await discoveryEngine.discover({ tcode: 'F-53', mode: 'MOCK', systemId: 'S21-200-DEMO' });
    const match = await matchingEngine.match({
      transaction: discovery,
      candidateApps: [
        {
          appId: 'F1612',
          appName: 'Post Outgoing Payments',
          appType: 'Transactional',
          uiTechnology: 'SAP Fiori elements',
          leadingTransactionCodes: ['F-53'],
          productVersion: 'SAP S/4HANA 2023',
          semanticObject: 'Supplier',
          semanticAction: 'postOutgoingPayments',
          odataServices: ['FAP_PAYMENT_POST_SRV']
        },
        {
          appId: 'F1367',
          appName: 'Clear Outgoing Payments',
          appType: 'Transactional',
          uiTechnology: 'SAP Fiori elements',
          relatedTCodes: ['F-53'],
          productVersion: 'SAP S/4HANA 2023',
          semanticObject: 'Supplier',
          semanticAction: 'clearOutgoingPayments',
          odataServices: ['FAP_MANUAL_CLEARING_SRV']
        }
      ]
    });

    assert.equal(match.totalCandidatesEvaluated, 2);
    assert.equal(match.manualSelectionAllowed, true);
    assert.equal(match.candidateComparison.length, 2);
    assert.equal(match.candidateComparison[0].appId, 'F1612');
    assert.equal(match.candidateComparison[0].semanticObject, 'Supplier');
  });

  it('5. Valid custom Z* transaction routes to CUSTOM_WORKFLOW with screenshot & requirements without fabricating SAP existence', async () => {
    const discoveryEngine = new TransactionDiscoveryEngine();
    const discovery = await discoveryEngine.discover({ tcode: 'z_cust_pay', mode: 'MOCK', systemId: 'S21-200-DEMO' });

    assert.equal(discovery.success, true);
    assert.equal(discovery.tcode, 'Z_CUST_PAY');
    assert.equal(discovery.classification, 'CUSTOM');
    assert.equal(discovery.exists, null);
    assert.equal(discovery.verificationStatus, 'PENDING_VERIFICATION');
    assert.equal(discovery.routing.workflow, 'CUSTOM_WORKFLOW');
    assert.equal(discovery.routing.requiresScreenshot, true);
    assert.equal(discovery.routing.requiresCustomerRequirements, true);
  });

  it('6. Valid custom Y* transaction routes to CUSTOM_WORKFLOW', async () => {
    const discoveryEngine = new TransactionDiscoveryEngine();
    const discovery = await discoveryEngine.discover({ tcode: 'Y_ORDER_MGMT', mode: 'MOCK', systemId: 'S21-200-DEMO' });

    assert.equal(discovery.success, true);
    assert.equal(discovery.classification, 'CUSTOM');
    assert.equal(discovery.routing.workflow, 'CUSTOM_WORKFLOW');
    assert.equal(discovery.routing.requiresScreenshot, true);
  });

  it('7. Invalid syntax and nonexistent non-Z/Y transactions stop processing accurately', async () => {
    const discoveryEngine = new TransactionDiscoveryEngine();

    const invalid = await discoveryEngine.discover({ tcode: 'AB@123!', mode: 'MOCK' });
    assert.equal(invalid.success, false);
    assert.equal(invalid.statusCode, 'INVALID_TCODE_FORMAT');
    assert.equal(invalid.httpStatus, 400);

    const nonexistent = await discoveryEngine.discover({ tcode: 'ABC123', mode: 'MOCK', systemId: 'S21-200-DEMO' });
    assert.equal(nonexistent.success, false);
    assert.equal(nonexistent.statusCode, 'NOT_FOUND');
    assert.equal(nonexistent.exists, false);
    assert.equal(nonexistent.classification, 'NON_EXISTENT');
    assert.equal(nonexistent.routing.workflow, 'STOP_NOT_FOUND');
  });

  it('8. SAP connection unavailable reports VERIFICATION_UNAVAILABLE and never classifies as NON_EXISTENT', async () => {
    const mockLiveAdapter = {
      discoverTransaction: async () => ({
        success: false,
        statusCode: 'LIVE_CONNECTION_FAILED',
        httpStatus: 503,
        errorMessage: 'ECONNREFUSED S21'
      })
    };
    const discoveryEngine = new TransactionDiscoveryEngine({ liveDiscoveryAdapter: mockLiveAdapter });
    const res = await discoveryEngine.discover({ tcode: 'ME21N', useLiveSap: true, systemId: 'S21-200' });

    assert.equal(res.success, false);
    assert.equal(res.statusCode, 'CONNECTION_ERROR');
    assert.equal(res.verificationStatus, 'VERIFICATION_UNAVAILABLE');
    assert.equal(res.exists, null);
    assert.equal(res.routing.workflow, 'SAP_UNAVAILABLE');
    assert.notEqual(res.transactionIdentity.sapExistenceVerification.classification, 'NON_EXISTENT');
  });

  it('9. Mock/fixture metadata preserves FIXTURE canonical provenance and standard discovery summary', async () => {
    const discoveryEngine = new TransactionDiscoveryEngine();
    const res = await discoveryEngine.discover({ tcode: 'ME21N', mode: 'MOCK', systemId: 'S21-200-DEMO' });

    assert.equal(res.success, true);
    assert.equal(res.canonicalProvenance, CANONICAL_PROVENANCE.FIXTURE);
    assert.equal(normalizeProvenance('LIVE_SAP'), CANONICAL_PROVENANCE.LIVE_VERIFIED);
    assert.equal(normalizeProvenance('CUSTOMER_PROVIDED'), CANONICAL_PROVENANCE.USER_PROVIDED);
    assert.equal(res.standardTechnicalDiscovery.tcode, 'ME21N');
    assert.equal(res.standardTechnicalDiscovery.requiresScreenshot, false);
  });

  it('10. Incomplete metadata surfaces missingInformation and unavailable catalogue returns MATCHING_UNAVAILABLE', async () => {
    const summary = technicalEvidenceEngine.buildStandardTechnicalSummary({
      tcode: 'VA01',
      description: 'Create Sales Order',
      program: null,
      packageName: null
    });

    assert.ok(summary.missingInformation.length >= 6);
    assert.equal(summary.requiresScreenshot, false);

    const matchingEngine = new FioriMatchingEngine();
    const unavailableMatch = await matchingEngine.match({
      transaction: { tcode: 'VA01', transactionDescription: 'Create Sales Order' },
      candidateApps: [],
      catalogueUnavailable: true
    });

    assert.equal(unavailableMatch.success, false);
    assert.equal(unavailableMatch.matchClassification, MATCH_CLASSIFICATIONS.MATCHING_UNAVAILABLE);
    assert.equal(unavailableMatch.statusCode, 'MATCHING_UNAVAILABLE');
    assert.notEqual(unavailableMatch.matchClassification, MATCH_CLASSIFICATIONS.NO_MATCH_CONFIRMED);
  });

  it('11. Custom Z/Y verification handles authoritative existing, authoritative nonexistent (NOT_FOUND), and unavailable SAP', async () => {
    const existingLiveAdapter = {
      discoverTransaction: async (tcode) => ({
        success: true,
        verificationStatus: 'VERIFIED',
        transaction: {
          tcode,
          exists: true,
          description: 'Custom Vendor Payment Run',
          program: 'Z_PAY_RUN',
          packageName: 'ZFIN',
          softwareComponent: 'HOME',
          classification: 'CUSTOM'
        }
      })
    };
    const existingEngine = new TransactionDiscoveryEngine({ liveDiscoveryAdapter: existingLiveAdapter });
    const existingRes = await existingEngine.discover({ tcode: 'ZPAY01', useLiveSap: true, systemId: 'S21-200' });
    assert.equal(existingRes.success, true);
    assert.equal(existingRes.exists, true);
    assert.equal(existingRes.routing.workflow, 'CUSTOM_WORKFLOW');

    const nonexistentLiveAdapter = {
      discoverTransaction: async () => ({
        success: false,
        statusCode: 'NOT_FOUND',
        httpStatus: 404,
        errorMessage: 'Transaction ZNOEXIST does not exist in TSTC'
      })
    };
    const nonexistentEngine = new TransactionDiscoveryEngine({ liveDiscoveryAdapter: nonexistentLiveAdapter });
    const nonexistentRes = await nonexistentEngine.discover({ tcode: 'ZNOEXIST', useLiveSap: true, systemId: 'S21-200' });
    assert.equal(nonexistentRes.success, false);
    assert.equal(nonexistentRes.statusCode, 'NOT_FOUND');
    assert.equal(nonexistentRes.exists, false);
    assert.equal(nonexistentRes.routing.workflow, 'STOP_NOT_FOUND');

    const unavailableLiveAdapter = {
      discoverTransaction: async () => ({
        success: false,
        statusCode: 'LIVE_CONNECTION_FAILED',
        httpStatus: 503,
        errorMessage: 'SAP destination unreachable'
      })
    };
    const unavailableEngine = new TransactionDiscoveryEngine({ liveDiscoveryAdapter: unavailableLiveAdapter });
    const unavailableRes = await unavailableEngine.discover({ tcode: 'YUNREACH', useLiveSap: true, systemId: 'S21-200' });
    assert.equal(unavailableRes.success, false);
    assert.equal(unavailableRes.verificationStatus, 'VERIFICATION_UNAVAILABLE');
    assert.equal(unavailableRes.exists, null);
    assert.equal(unavailableRes.routing.workflow, 'SAP_UNAVAILABLE');
  });

  it('12. Incomplete Fiori catalogue returns SEARCH_INCOMPLETE and never initiates BUILD_NEW', async () => {
    const matchingEngine = new FioriMatchingEngine();
    const res = await matchingEngine.match({
      transaction: { tcode: 'OVXI', transactionDescription: 'Distribution channels', classification: 'STANDARD' },
      candidateApps: [],
      catalogueCompleteness: { isComplete: false, completenessState: 'INCOMPLETE' }
    });

    assert.equal(res.statusCode, 'SEARCH_INCOMPLETE');
    assert.equal(res.matchClassification, MATCH_CLASSIFICATIONS.NO_MATCH_PENDING);
    assert.notEqual(res.decision, 'BUILD_NEW');
    assert.equal(res.autonomousModernizationPrep, null);
  });
});
