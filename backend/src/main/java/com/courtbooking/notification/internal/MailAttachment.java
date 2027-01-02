package com.courtbooking.notification.internal;

record MailAttachment(String filename, String contentType, byte[] content) {
}
