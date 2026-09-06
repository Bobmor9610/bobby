import { operationsService } from '../services/api';

const dataOf = (response) => response?.data || {};

export const customerEngagementRepository = {
  async getSummary(config = {}) {
    return dataOf(await operationsService.getCustomerEngagementSummary(config));
  },
  async listFollowUps(params = {}, config = {}) {
    return dataOf(await operationsService.listCustomerEngagementFollowUps(params, config));
  },
  async materializeFollowUps(config = {}) {
    return dataOf(await operationsService.materializeCustomerEngagementFollowUps(config));
  },
  async listTimeline(params = {}, config = {}) {
    return dataOf(await operationsService.listCustomerEngagementTimeline(params, config));
  },
  async getSubjectContact(subject, config = {}) {
    const params = subject?.kind === 'project-site' ? { projectId: subject.projectId } : {};
    return dataOf(await operationsService.getCustomerSubjectContact(subject?.kind, subject?.id, params, config));
  },
  async listSubjectInteractions(kind, id, params = {}, config = {}) {
    return dataOf(await operationsService.listCustomerSubjectInteractions(kind, id, params, config));
  },
  async recordInteraction(kind, id, payload, config = {}) {
    return dataOf(await operationsService.recordCustomerInteraction(kind, id, payload, config));
  },
  async updateFollowUp(followUpId, payload, config = {}) {
    return dataOf(await operationsService.updateCustomerFollowUp(followUpId, payload, config));
  },
};

export default customerEngagementRepository;
