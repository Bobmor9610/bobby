import React from 'react';

function PhotoSourceInput({ capture, disabled, label, onSelect, source }) {
  return (
    <label className="btn-light ops-file-label closure-file-label">
      <input
        accept="image/*"
        {...(capture ? { capture } : {})}
        data-photo-source={source}
        disabled={disabled}
        hidden
        type="file"
        onChange={(event) => {
          const nextFile = event.target.files?.[0] || null;
          onSelect(nextFile);
          event.target.value = '';
        }}
      />
      {label}
    </label>
  );
}

export default function TechnicianPhotoPicker({ cameraLabel, disabled = false, galleryLabel, onSelect }) {
  return (
    <div className="closure-photo-source-actions">
      <PhotoSourceInput
        capture="environment"
        disabled={disabled}
        label={cameraLabel}
        onSelect={onSelect}
        source="camera"
      />
      <PhotoSourceInput
        disabled={disabled}
        label={galleryLabel}
        onSelect={onSelect}
        source="gallery"
      />
    </div>
  );
}
